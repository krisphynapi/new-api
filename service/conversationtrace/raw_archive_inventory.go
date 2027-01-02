package conversationtrace

import (
	"context"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	rawArchiveBrowseCacheTTL = 30 * time.Second
	rawArchiveBrowseMaxFiles = 500
	rawArchiveListMarker     = "RAW_ARCHIVE_LIST_MARKER"
)

// RawArchiveFile is one archived file visible on the archive server.
type RawArchiveFile struct {
	Name     string `json:"name"`
	Path     string `json:"path"`
	Size     int64  `json:"size"`
	Modified string `json:"modified,omitempty"`
}

// RawArchiveBrowse is the response for GET /archive/browse.
type RawArchiveBrowse struct {
	Configured       bool             `json:"configured"`
	Reachable        bool             `json:"reachable"`
	Error            string           `json:"error,omitempty"`
	RemotePath       string           `json:"remote_path"`
	Files            []RawArchiveFile `json:"files"`
	TotalFiles       int              `json:"total_files"`
	TotalBytes       int64            `json:"total_bytes"`
	DiskTotalBytes   int64            `json:"disk_total_bytes"`
	DiskUsedBytes    int64            `json:"disk_used_bytes"`
	DiskFreeBytes    int64            `json:"disk_free_bytes"`
	TransferredFiles int              `json:"transferred_files"`
	TransferredBytes int64            `json:"transferred_bytes"`
	LatestModified   string           `json:"latest_modified,omitempty"`
	ScannedAt        string           `json:"scanned_at"`
}

type rawArchiveRemoteFile struct {
	name     string
	path     string
	size     int64
	modified time.Time
}

var rawArchiveBrowseCache = struct {
	sync.Mutex
	loaded bool
	at     time.Time
	value  RawArchiveBrowse
}{}

// BrowseRawArchive returns the archive server disk inventory for the
// GET /archive/browse endpoint. A result is cached for ~30s; refresh forces
// a fresh remote listing. Configuration problems and SSH failures are
// returned as a reachable=false browse payload (HTTP 200-safe) instead of a
// transport-level error, and error strings never expose SSH key contents.
func BrowseRawArchive(ctx context.Context, refresh bool) (RawArchiveBrowse, error) {
	if !refresh {
		rawArchiveBrowseCache.Lock()
		cached := rawArchiveBrowseCache.loaded && time.Since(rawArchiveBrowseCache.at) < rawArchiveBrowseCacheTTL
		if cached {
			result := rawArchiveBrowseCache.value
			rawArchiveBrowseCache.Unlock()
			return result, nil
		}
		rawArchiveBrowseCache.Unlock()
	}

	result, err := browseRawArchiveRemote(ctx)
	if err != nil {
		return result, err
	}

	rawArchiveBrowseCache.Lock()
	rawArchiveBrowseCache.loaded = true
	rawArchiveBrowseCache.at = time.Now()
	rawArchiveBrowseCache.value = result
	rawArchiveBrowseCache.Unlock()
	return result, nil
}

// rawArchiveInventory carries the full parsed remote listing used by both the
// browse endpoint (which caps the returned files) and the analytics endpoint
// (which aggregates every entry).
type rawArchiveInventory struct {
	Configured       bool
	Reachable        bool
	Error            string
	RemotePath       string
	Entries          []rawArchiveRemoteFile
	TotalFiles       int
	TotalBytes       int64
	DiskTotalBytes   int64
	DiskUsedBytes    int64
	DiskFreeBytes    int64
	TransferredFiles int
	TransferredBytes int64
	LatestModified   *time.Time
}

// fetchRawArchiveInventory lists the archive directory remotely and parses the
// full entry list. outputLimit controls the SSH capture ceiling; browse keeps
// the small default while analytics passes a larger limit to avoid truncation.
func fetchRawArchiveInventory(ctx context.Context, outputLimit int) rawArchiveInventory {
	cfg := loadRawArchiveConfig()
	result := rawArchiveInventory{RemotePath: cfg.RemoteDir}

	history := loadRawArchiveHistory()
	result.TransferredFiles = len(history)
	for _, record := range history {
		result.TransferredBytes += record.ArchiveSize
	}

	if err := cfg.Validate(); err != nil {
		result.Configured = false
		result.Reachable = false
		return result
	}
	result.Configured = true

	remoteDir := rawArchiveShellQuote(cfg.RemoteDir)
	script := "df -PB1 -- " + remoteDir + " ; echo " + rawArchiveListMarker +
		" ; find " + remoteDir + " -maxdepth 2 -type f -printf '%s\\t%T@\\t%p\\n' | sort"

	output, err := runRawArchiveCommandLimited(ctx, rawArchiveSSHTimeout, outputLimit, "ssh",
		append(cfg.sshBaseArgs(), cfg.sshTarget(), script)...)
	if err != nil {
		result.Reachable = false
		result.Error = sanitizeRawArchiveError(err, cfg)
		return result
	}

	diskTotal, diskUsed, diskFree := parseRawArchiveDF(output)
	entries := parseRawArchiveFindEntries(output)
	var latestModified *time.Time
	for _, entry := range entries {
		result.TotalBytes += entry.size
		if latestModified == nil || entry.modified.After(*latestModified) {
			latest := entry.modified
			latestModified = &latest
		}
	}

	result.Reachable = true
	result.Entries = entries
	result.TotalFiles = len(entries)
	result.DiskTotalBytes = diskTotal
	result.DiskUsedBytes = diskUsed
	result.DiskFreeBytes = diskFree
	result.LatestModified = latestModified
	return result
}

func browseRawArchiveRemote(ctx context.Context) (RawArchiveBrowse, error) {
	inventory := fetchRawArchiveInventory(ctx, rawArchiveCommandOutputLimit)
	result := RawArchiveBrowse{
		Configured:       inventory.Configured,
		Reachable:        inventory.Reachable,
		Error:            inventory.Error,
		RemotePath:       inventory.RemotePath,
		Files:            []RawArchiveFile{},
		TotalFiles:       inventory.TotalFiles,
		TotalBytes:       inventory.TotalBytes,
		DiskTotalBytes:   inventory.DiskTotalBytes,
		DiskUsedBytes:    inventory.DiskUsedBytes,
		DiskFreeBytes:    inventory.DiskFreeBytes,
		TransferredFiles: inventory.TransferredFiles,
		TransferredBytes: inventory.TransferredBytes,
		ScannedAt:        time.Now().UTC().Format(time.RFC3339),
	}
	if inventory.LatestModified != nil {
		result.LatestModified = inventory.LatestModified.UTC().Format(time.RFC3339)
	}
	files, totalFiles, totalBytes, latestModified := assembleRawArchiveFiles(inventory.Entries, rawArchiveBrowseMaxFiles)
	result.Files = files
	if totalFiles > 0 {
		result.TotalFiles = totalFiles
		result.TotalBytes = totalBytes
	}
	if latestModified != nil {
		result.LatestModified = latestModified.UTC().Format(time.RFC3339)
	}
	return result, nil
}

// splitRawArchiveList separates the df output and the find output around the
// marker line emitted by the remote script.
func splitRawArchiveList(output string) (dfSection, findSection string) {
	var dfLines, findLines []string
	section := 0
	for line := range strings.SplitSeq(output, "\n") {
		if strings.TrimSpace(line) == rawArchiveListMarker {
			section = 1
			continue
		}
		if section == 0 {
			dfLines = append(dfLines, line)
		} else {
			findLines = append(findLines, line)
		}
	}
	return strings.Join(dfLines, "\n"), strings.Join(findLines, "\n")
}

// parseRawArchiveDF parses a `df -PB1` section. Block counts are reported in
// bytes; the header row and any malformed row are skipped.
func parseRawArchiveDF(output string) (total, used, free int64) {
	dfSection, _ := splitRawArchiveList(output)
	for line := range strings.SplitSeq(dfSection, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		total, errTotal := strconv.ParseInt(fields[1], 10, 64)
		available, errFree := strconv.ParseInt(fields[3], 10, 64)
		if errTotal != nil || errFree != nil {
			continue
		}
		used, errUsed := strconv.ParseInt(fields[2], 10, 64)
		if errUsed != nil {
			used = max(0, total-available)
		}
		return total, used, available
	}
	return 0, 0, 0
}

// parseRawArchiveFindEntries parses `find -printf '%s\t%T@\t%p\n'` lines.
// Malformed lines, negative sizes and unparseable timestamps are skipped.
func parseRawArchiveFindEntries(output string) []rawArchiveRemoteFile {
	_, findSection := splitRawArchiveList(output)
	entries := make([]rawArchiveRemoteFile, 0)
	for line := range strings.SplitSeq(findSection, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		sizeText, rest, okSize := strings.Cut(line, "\t")
		mtimeText, path, okPath := strings.Cut(rest, "\t")
		if !okSize || !okPath || path == "" {
			continue
		}
		size, err := strconv.ParseInt(strings.TrimSpace(sizeText), 10, 64)
		if err != nil || size < 0 {
			continue
		}
		mtime, err := strconv.ParseFloat(strings.TrimSpace(mtimeText), 64)
		if err != nil || mtime < 0 {
			continue
		}
		sec := int64(mtime)
		nsec := int64((mtime - float64(sec)) * float64(time.Second))
		entries = append(entries, rawArchiveRemoteFile{
			name:     filepath.Base(path),
			path:     path,
			size:     size,
			modified: time.Unix(sec, nsec).UTC(),
		})
	}
	return entries
}

// assembleRawArchiveFiles sorts entries newest first (name ascending as the
// tie-breaker), computes full-list totals, and caps the returned slice to
// maxFiles. totalFiles/totalBytes reflect the full parsed list before the cap.
func assembleRawArchiveFiles(entries []rawArchiveRemoteFile, maxFiles int) (files []RawArchiveFile, totalFiles int, totalBytes int64, latestModified *time.Time) {
	ordered := slices.Clone(entries)
	slices.SortFunc(ordered, func(a, b rawArchiveRemoteFile) int {
		if !a.modified.Equal(b.modified) {
			if a.modified.After(b.modified) {
				return -1
			}
			return 1
		}
		return strings.Compare(a.name, b.name)
	})

	totalFiles = len(ordered)
	for _, entry := range ordered {
		totalBytes += entry.size
		if latestModified == nil || entry.modified.After(*latestModified) {
			latest := entry.modified
			latestModified = &latest
		}
	}

	files = make([]RawArchiveFile, 0, min(maxFiles, len(ordered)))
	for _, entry := range ordered {
		if len(files) >= maxFiles {
			break
		}
		files = append(files, RawArchiveFile{
			Name:     entry.name,
			Path:     entry.path,
			Size:     entry.size,
			Modified: entry.modified.Format(time.RFC3339),
		})
	}
	return files, totalFiles, totalBytes, latestModified
}

// sanitizeRawArchiveError removes any local SSH key path from the runner
// error before it reaches the API response.
func sanitizeRawArchiveError(err error, cfg rawArchiveConfig) string {
	message := err.Error()
	if cfg.KeyPath != "" {
		message = strings.ReplaceAll(message, cfg.KeyPath, "<ssh-key>")
	}
	return "archive server unreachable: " + tailString(message, 300)
}
