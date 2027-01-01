package conversationtrace

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

const rawS3InventoryCacheTTL = 45 * time.Second

// errRawS3PrefixOutsideRoot signals that the requested browse prefix escapes
// the configured root prefix. The controller maps it to a 400-style response;
// the service payload still carries the error message for the UI.
var errRawS3PrefixOutsideRoot = errors.New("requested S3 prefix is outside the configured root prefix")

// RawS3Folder is an immediate child folder under a browsed S3 prefix.
type RawS3Folder struct {
	Prefix         string `json:"prefix"`
	Name           string `json:"name"`
	Objects        int    `json:"objects"`
	Bytes          int64  `json:"bytes"`
	LatestModified string `json:"latest_modified,omitempty"`
}

// RawS3File is a direct object under a browsed S3 prefix.
type RawS3File struct {
	Key          string `json:"key"`
	Name         string `json:"name"`
	Size         int64  `json:"size"`
	Modified     string `json:"modified,omitempty"`
	ETag         string `json:"etag,omitempty"`
	StorageClass string `json:"storage_class,omitempty"`
}

// RawS3Browse is the S3 directory browser response for GET /s3/browse.
type RawS3Browse struct {
	Configured     bool          `json:"configured"`
	Reachable      bool          `json:"reachable"`
	Error          string        `json:"error,omitempty"`
	Bucket         string        `json:"bucket"`
	RootPrefix     string        `json:"root_prefix"`
	Prefix         string        `json:"prefix"`
	Folders        []RawS3Folder `json:"folders"`
	Files          []RawS3File   `json:"files"`
	TotalObjects   int           `json:"total_objects"`
	TotalBytes     int64         `json:"total_bytes"`
	HistoryObjects int           `json:"history_objects"`
	HistoryBytes   int64         `json:"history_bytes"`
	LatestModified string        `json:"latest_modified,omitempty"`
	ScannedAt      string        `json:"scanned_at"`
}

// RawS3ReconcileResult is the historical backfill result for POST /s3/reconcile.
type RawS3ReconcileResult struct {
	Scanned  int `json:"scanned"`
	Imported int `json:"imported"`
	Updated  int `json:"updated"`
	Skipped  int `json:"skipped"`
	Failed   int `json:"failed"`
}

type rawS3InventoryObject struct {
	Key          string
	Size         int64
	LastModified time.Time
	ETag         string
	StorageClass string
}

type rawS3InventoryCacheEntry struct {
	cacheKey string
	cachedAt time.Time
	objects  []rawS3InventoryObject
}

var rawS3InventoryCache = struct {
	sync.Mutex
	entry *rawS3InventoryCacheEntry
}{}

// invalidateRawS3InventoryCache drops the cached S3 listing after an upload or
// S3 settings change so the next browse reflects the new bucket state.
func invalidateRawS3InventoryCache() {
	rawS3InventoryCache.Lock()
	rawS3InventoryCache.entry = nil
	rawS3InventoryCache.Unlock()
}

// normalizeRawS3RootPrefix trims surrounding slashes and whitespace and returns
// the stored root prefix: empty when blank, otherwise ending with '/'.
func normalizeRawS3RootPrefix(raw string) string {
	trimmed := strings.Trim(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return ""
	}
	return trimmed + "/"
}

// normalizeRawS3BrowsePrefix normalizes a requested browse prefix and keeps it
// under rootPrefix. It returns the normalized prefix ending with '/'. An error
// is returned when the prefix escapes the root (dot segments, backslashes or
// keys outside the root).
func normalizeRawS3BrowsePrefix(requested, root string) (string, error) {
	trimmed := strings.Trim(strings.TrimSpace(requested), "/")
	if trimmed == "" {
		return root, nil
	}
	for segment := range strings.SplitSeq(trimmed, "/") {
		if segment == "" || segment == "." || segment == ".." {
			return "", errRawS3PrefixOutsideRoot
		}
	}
	if strings.ContainsAny(trimmed, "\\") {
		return "", errRawS3PrefixOutsideRoot
	}
	if root == "" {
		return trimmed + "/", nil
	}
	rootBase := strings.TrimSuffix(root, "/")
	if trimmed == rootBase || strings.HasPrefix(trimmed, root) {
		return trimmed + "/", nil
	}
	return "", errRawS3PrefixOutsideRoot
}

func rawS3ChildPrefixName(parentPrefix, childPrefix string) string {
	relative := strings.TrimSuffix(strings.TrimPrefix(childPrefix, parentPrefix), "/")
	if index := strings.LastIndex(relative, "/"); index >= 0 {
		relative = relative[index+1:]
	}
	if relative == "" {
		return childPrefix
	}
	return relative
}

type rawS3KeyParts struct {
	Date     string
	Model    string
	FileName string
}

// parseRawS3KeyParts splits a relative S3 key into date/model/file name with
// graceful fallbacks: model defaults to unknown, date to the supplied current
// date. It never panics on malformed keys.
func parseRawS3KeyParts(key, rootPrefix string, now time.Time) rawS3KeyParts {
	relative := strings.TrimPrefix(strings.TrimSuffix(strings.TrimPrefix(key, rootPrefix), "/"), "/")
	segments := strings.Split(relative, "/")
	parts := rawS3KeyParts{
		Date:     now.Format("2006-01-02"),
		Model:    "unknown",
		FileName: segments[len(segments)-1],
	}
	if len(segments) >= 2 && segments[len(segments)-2] != "" {
		parts.Model = segments[len(segments)-2]
	}
	if len(segments) >= 3 && segments[len(segments)-3] != "" {
		parts.Date = segments[len(segments)-3]
	}
	return parts
}

func formatRawS3Time(value time.Time) string {
	if value.IsZero() {
		return ""
	}
	return value.UTC().Format(time.RFC3339)
}

func listRawS3RootObjects(ctx context.Context, settings RawUploadSettings, rootPrefix string) ([]rawS3InventoryObject, error) {
	client, err := rawUploadS3Client(settings)
	if err != nil {
		return nil, err
	}
	paginator := s3.NewListObjectsV2Paginator(client, &s3.ListObjectsV2Input{
		Bucket: aws.String(settings.Bucket),
		Prefix: aws.String(rootPrefix),
	})
	var objects []rawS3InventoryObject
	for paginator.HasMorePages() {
		page, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}
		for _, item := range page.Contents {
			if item.Key == nil {
				continue
			}
			objects = append(objects, rawS3InventoryObject{
				Key:          aws.ToString(item.Key),
				Size:         aws.ToInt64(item.Size),
				LastModified: aws.ToTime(item.LastModified),
				ETag:         aws.ToString(item.ETag),
				StorageClass: string(item.StorageClass),
			})
		}
	}
	return objects, nil
}

func cachedRawS3Objects(ctx context.Context, settings RawUploadSettings, rootPrefix string, refresh bool) ([]rawS3InventoryObject, time.Time, error) {
	cacheKey := settings.Endpoint + "|" + settings.Bucket + "|" + rootPrefix
	rawS3InventoryCache.Lock()
	defer rawS3InventoryCache.Unlock()
	entry := rawS3InventoryCache.entry
	if !refresh && entry != nil && entry.cacheKey == cacheKey && time.Since(entry.cachedAt) < rawS3InventoryCacheTTL {
		return entry.objects, entry.cachedAt, nil
	}
	objects, err := listRawS3RootObjects(ctx, settings, rootPrefix)
	if err != nil {
		return nil, time.Time{}, err
	}
	rawS3InventoryCache.entry = &rawS3InventoryCacheEntry{
		cacheKey: cacheKey,
		cachedAt: time.Now(),
		objects:  objects,
	}
	return objects, rawS3InventoryCache.entry.cachedAt, nil
}

type rawS3FolderAggregate struct {
	prefix  string
	name    string
	objects int
	bytes   int64
	latest  time.Time
}

func aggregateRawS3Inventory(objects []rawS3InventoryObject, requested, rootPrefix string, scannedAt time.Time) RawS3Browse {
	browse := RawS3Browse{
		Reachable:  true,
		RootPrefix: rootPrefix,
		Prefix:     requested,
		Folders:    []RawS3Folder{},
		Files:      []RawS3File{},
		ScannedAt:  formatRawS3Time(scannedAt),
	}
	folders := make(map[string]*rawS3FolderAggregate)
	var latest time.Time
	for _, obj := range objects {
		browse.TotalObjects++
		browse.TotalBytes += obj.Size
		if strings.HasSuffix(obj.Key, ".jsonl") {
			browse.HistoryObjects++
			browse.HistoryBytes += obj.Size
		}
		if !obj.LastModified.IsZero() && obj.LastModified.After(latest) {
			latest = obj.LastModified
		}
		if !strings.HasPrefix(obj.Key, requested) || strings.HasSuffix(obj.Key, "/") {
			continue
		}
		relative := strings.TrimPrefix(obj.Key, requested)
		if relative == "" {
			continue
		}
		if index := strings.Index(relative, "/"); index >= 0 {
			childPrefix := requested + relative[:index+1]
			folder := folders[childPrefix]
			if folder == nil {
				folder = &rawS3FolderAggregate{prefix: childPrefix, name: rawS3ChildPrefixName(requested, childPrefix)}
				folders[childPrefix] = folder
			}
			folder.objects++
			folder.bytes += obj.Size
			if !obj.LastModified.IsZero() && obj.LastModified.After(folder.latest) {
				folder.latest = obj.LastModified
			}
			continue
		}
		browse.Files = append(browse.Files, RawS3File{
			Key:          obj.Key,
			Name:         relative,
			Size:         obj.Size,
			Modified:     formatRawS3Time(obj.LastModified),
			ETag:         obj.ETag,
			StorageClass: obj.StorageClass,
		})
	}
	browse.LatestModified = formatRawS3Time(latest)
	for _, folder := range folders {
		browse.Folders = append(browse.Folders, RawS3Folder{
			Prefix:         folder.prefix,
			Name:           folder.name,
			Objects:        folder.objects,
			Bytes:          folder.bytes,
			LatestModified: formatRawS3Time(folder.latest),
		})
	}
	sort.Slice(browse.Folders, func(i, j int) bool {
		if browse.Folders[i].Name != browse.Folders[j].Name {
			return browse.Folders[i].Name < browse.Folders[j].Name
		}
		return browse.Folders[i].Prefix < browse.Folders[j].Prefix
	})
	sort.Slice(browse.Files, func(i, j int) bool {
		if browse.Files[i].Name != browse.Files[j].Name {
			return browse.Files[i].Name < browse.Files[j].Name
		}
		return browse.Files[i].Key < browse.Files[j].Key
	})
	return browse
}

func redactRawS3Error(settings RawUploadSettings, err error) string {
	message := err.Error()
	if settings.SecretKey != "" {
		message = strings.ReplaceAll(message, settings.SecretKey, "***")
	}
	if settings.AccessKey != "" {
		message = strings.ReplaceAll(message, settings.AccessKey, "***")
	}
	return "failed to list S3 objects: " + message
}

// BrowseRawS3 lists the immediate child folders and direct objects under the
// requested prefix, plus global inventory totals for the root prefix. S3
// failures are reported as reachable=false with an error message instead of a
// hard error, so the UI can show the failure state.
func BrowseRawS3(ctx context.Context, prefix string, refresh bool) (RawS3Browse, error) {
	settings := loadRawUploadSettings()
	view := rawUploadSettingsView(settings)
	rootPrefix := normalizeRawS3RootPrefix(settings.Prefix)
	requested, prefixErr := normalizeRawS3BrowsePrefix(prefix, rootPrefix)
	if prefixErr != nil {
		return RawS3Browse{
			Configured: view.Configured,
			Reachable:  false,
			Error:      errRawS3PrefixOutsideRoot.Error(),
			Bucket:     settings.Bucket,
			RootPrefix: rootPrefix,
			Prefix:     rootPrefix,
			Folders:    []RawS3Folder{},
			Files:      []RawS3File{},
		}, prefixErr
	}
	if !view.Configured {
		return RawS3Browse{
			Configured: false,
			Reachable:  false,
			Bucket:     settings.Bucket,
			RootPrefix: rootPrefix,
			Prefix:     requested,
			Folders:    []RawS3Folder{},
			Files:      []RawS3File{},
		}, nil
	}
	if err := ValidateRawUploadSettings(settings); err != nil {
		return RawS3Browse{
			Configured: false,
			Reachable:  false,
			Error:      err.Error(),
			Bucket:     settings.Bucket,
			RootPrefix: rootPrefix,
			Prefix:     requested,
			Folders:    []RawS3Folder{},
			Files:      []RawS3File{},
		}, nil
	}
	objects, scannedAt, err := cachedRawS3Objects(ctx, settings, rootPrefix, refresh)
	if err != nil {
		common.SysError(common.LogText("failed to list rawdata S3 inventory: %v", err))
		return RawS3Browse{
			Configured: true,
			Reachable:  false,
			Error:      redactRawS3Error(settings, err),
			Bucket:     settings.Bucket,
			RootPrefix: rootPrefix,
			Prefix:     requested,
			Folders:    []RawS3Folder{},
			Files:      []RawS3File{},
		}, nil
	}
	browse := aggregateRawS3Inventory(objects, requested, rootPrefix, scannedAt)
	browse.Configured = view.Configured
	browse.Bucket = settings.Bucket
	return browse, nil
}

// rawS3ReconcileChunkID derives a stable, idempotent chunk ID from the S3 key.
func rawS3ReconcileChunkID(key string) string {
	sum := sha256.Sum256([]byte(key))
	return "s3-" + hex.EncodeToString(sum[:])[:16]
}

// ReconcileRawS3 backfills historical JSONL objects already present in S3 into
// the local upload index. Existing non-deleted chunks are updated when their
// S3 metadata changed; explicit deleted entries are never resurrected.
// The operation is idempotent.
func ReconcileRawS3(ctx context.Context) (RawS3ReconcileResult, error) {
	settings := loadRawUploadSettings()
	view := rawUploadSettingsView(settings)
	result := RawS3ReconcileResult{}
	if !view.Configured {
		return result, errors.New("S3 storage is not configured")
	}
	if err := ValidateRawUploadSettings(settings); err != nil {
		return result, err
	}
	rootPrefix := normalizeRawS3RootPrefix(settings.Prefix)
	objects, err := listRawS3RootObjects(ctx, settings, rootPrefix)
	if err != nil {
		common.SysError(common.LogText("failed to list rawdata S3 objects during reconcile: %v", err))
		return result, err
	}

	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return result, err
	}

	now := time.Now().UTC()
	var imported, updated, skipped, failed int
	previousChunks := make(map[string]RawUploadChunk)
	addedIDs := make(map[string]bool)

	for _, obj := range objects {
		if !strings.HasSuffix(obj.Key, ".jsonl") {
			continue
		}
		result.Scanned++
		parts := parseRawS3KeyParts(obj.Key, rootPrefix, now)
		uploadedAt := obj.LastModified
		if uploadedAt.IsZero() {
			uploadedAt = now
		}

		matchedID := ""
		deletedMatch := false
		for id, chunk := range rawUploadStore.chunks {
			if chunk.Status == RawUploadStatusDeleted {
				continue
			}
			if chunk.S3Key == obj.Key || rawUploadChunkObjectKey(settings, chunk) == obj.Key {
				matchedID = id
				break
			}
		}
		if matchedID == "" {
			for id, chunk := range rawUploadStore.chunks {
				if chunk.Status != RawUploadStatusDeleted {
					continue
				}
				if chunk.S3Key == obj.Key || rawUploadChunkObjectKey(settings, chunk) == obj.Key {
					matchedID = id
					deletedMatch = true
					break
				}
			}
		}
		if matchedID != "" {
			if deletedMatch {
				skipped++
				continue
			}
			chunk := rawUploadStore.chunks[matchedID]
			previousChunks[matchedID] = chunk
			changed := false
			s3URI := rawUploadS3URI(settings.Bucket, obj.Key)
			if chunk.S3Key != obj.Key || chunk.S3URI != s3URI || chunk.Size != obj.Size {
				chunk.S3Key = obj.Key
				chunk.S3URI = s3URI
				chunk.Size = obj.Size
				changed = true
			}
			if chunk.Status != RawUploadStatusUploaded {
				chunk.Status = RawUploadStatusUploaded
				chunk.UploadedAt = &uploadedAt
				changed = true
			}
			if changed {
				rawUploadStore.chunks[matchedID] = chunk
				updated++
			} else {
				skipped++
			}
			continue
		}

		chunkID := rawS3ReconcileChunkID(obj.Key)
		previousChunks[chunkID] = RawUploadChunk{}
		addedIDs[chunkID] = true
		rawUploadStore.chunks[chunkID] = RawUploadChunk{
			ID:         chunkID,
			Date:       parts.Date,
			Model:      parts.Model,
			FileName:   parts.FileName,
			S3Key:      obj.Key,
			S3URI:      rawUploadS3URI(settings.Bucket, obj.Key),
			Size:       obj.Size,
			Records:    0,
			Status:     RawUploadStatusUploaded,
			CreatedAt:  now,
			UploadedAt: &uploadedAt,
		}
		imported++
	}

	if imported+updated > 0 {
		if err := saveRawUploadIndexLocked(); err != nil {
			for id, previous := range previousChunks {
				if addedIDs[id] {
					delete(rawUploadStore.chunks, id)
					continue
				}
				rawUploadStore.chunks[id] = previous
			}
			return result, err
		}
	}

	result.Imported = imported
	result.Updated = updated
	result.Skipped = skipped
	result.Failed = failed
	return result, nil
}
