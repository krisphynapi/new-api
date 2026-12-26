package conversationtrace

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/feature/s3/manager"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/google/uuid"
)

const (
	RawUploadSettingsOptionKey = "conversation_raw_upload_setting"

	RawUploadStatusReady     = "ready"
	RawUploadStatusUploading = "uploading"
	RawUploadStatusUploaded  = "uploaded"
	RawUploadStatusDeleted   = "deleted"

	rawUploadIndexName = "index.json"
	rawUploadDirName   = "upload"

	rawUploadEndpointEnv  = "CONVERSATION_RAW_UPLOAD_S3_ENDPOINT"
	rawUploadBucketEnv    = "CONVERSATION_RAW_UPLOAD_S3_BUCKET"
	rawUploadRegionEnv    = "CONVERSATION_RAW_UPLOAD_S3_REGION"
	rawUploadPrefixEnv    = "CONVERSATION_RAW_UPLOAD_S3_PREFIX"
	rawUploadAccessKeyEnv = "CONVERSATION_RAW_UPLOAD_S3_ACCESS_KEY"
	rawUploadSecretKeyEnv = "CONVERSATION_RAW_UPLOAD_S3_SECRET_KEY"
)

var (
	rawUploadChunkBytes int64 = 10 << 30
	rawUploadTimeout          = 6 * time.Hour

	rawUploadBucketPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$`)
	rawUploadRegionPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)
	beijingLocation        = loadBeijingLocation()
)

type RawUploadSettings struct {
	Endpoint  string `json:"endpoint"`
	Bucket    string `json:"bucket"`
	Region    string `json:"region"`
	Prefix    string `json:"prefix"`
	AccessKey string `json:"access_key"`
	SecretKey string `json:"secret_key,omitempty"`
}

type RawUploadSettingsView struct {
	Endpoint         string `json:"endpoint"`
	Bucket           string `json:"bucket"`
	Region           string `json:"region"`
	Prefix           string `json:"prefix"`
	AccessKey        string `json:"access_key"`
	SecretConfigured bool   `json:"secret_configured"`
	Configured       bool   `json:"configured"`
}

type RawUploadChunk struct {
	ID         string     `json:"id"`
	Date       string     `json:"date"`
	Model      string     `json:"model"`
	FileName   string     `json:"file_name"`
	S3Key      string     `json:"s3_key"`
	S3URI      string     `json:"s3_uri"`
	Size       int64      `json:"size"`
	Records    int        `json:"records"`
	Status     string     `json:"status"`
	Error      string     `json:"error,omitempty"`
	CreatedAt  time.Time  `json:"created_at"`
	UploadedAt *time.Time `json:"uploaded_at,omitempty"`
}

type RawUploadSummary struct {
	UnexportedRecords int   `json:"unexported_records"`
	UnexportedSize    int64 `json:"unexported_size"`
	UploadedRecords   int   `json:"uploaded_records"`
	UploadedSize      int64 `json:"uploaded_size"`
	ReadyChunks       int   `json:"ready_chunks"`
	UploadedChunks    int   `json:"uploaded_chunks"`
}

type RawUploadStatus struct {
	Settings RawUploadSettingsView `json:"settings"`
	Chunks   []RawUploadChunk      `json:"chunks"`
	Summary  RawUploadSummary      `json:"summary"`
}

type RawUploadPrepareResult struct {
	Created int              `json:"created"`
	Chunks  []RawUploadChunk `json:"chunks"`
}

type RawUploadDeleteResult struct {
	Deleted       int   `json:"deleted"`
	Size          int64 `json:"size"`
	DeletedChunks int   `json:"deleted_chunks"`
	Failed        int   `json:"failed"`
}

var rawUploadStore = struct {
	sync.Mutex
	loaded bool
	chunks map[string]RawUploadChunk
}{chunks: make(map[string]RawUploadChunk)}

var (
	rawUploadTaskOnce  sync.Once
	rawUploadPrepareMu sync.Mutex
)

func loadBeijingLocation() *time.Location {
	location, err := time.LoadLocation("Asia/Shanghai")
	if err == nil {
		return location
	}
	return time.FixedZone("Asia/Shanghai", 8*60*60)
}

func rawUploadDir() string {
	return filepath.Join(RawDirectory(), rawUploadDirName)
}

func ensureRawUploadDir() error {
	return os.MkdirAll(rawUploadDir(), 0o700)
}

func rawUploadIndexPath() string {
	return filepath.Join(rawUploadDir(), rawUploadIndexName)
}

func loadRawUploadSettings() RawUploadSettings {
	var settings RawUploadSettings
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[RawUploadSettingsOptionKey]
	common.OptionMapRWMutex.RUnlock()
	if raw != "" {
		_ = common.UnmarshalJsonStr(raw, &settings)
	}
	fill := func(target *string, env string) {
		if strings.TrimSpace(*target) == "" {
			*target = strings.TrimSpace(os.Getenv(env))
		}
	}
	fill(&settings.Endpoint, rawUploadEndpointEnv)
	fill(&settings.Bucket, rawUploadBucketEnv)
	fill(&settings.Region, rawUploadRegionEnv)
	fill(&settings.Prefix, rawUploadPrefixEnv)
	fill(&settings.AccessKey, rawUploadAccessKeyEnv)
	fill(&settings.SecretKey, rawUploadSecretKeyEnv)
	return settings
}

func rawUploadSettingsView(settings RawUploadSettings) RawUploadSettingsView {
	return RawUploadSettingsView{
		Endpoint:         settings.Endpoint,
		Bucket:           settings.Bucket,
		Region:           settings.Region,
		Prefix:           settings.Prefix,
		AccessKey:        settings.AccessKey,
		SecretConfigured: settings.SecretKey != "",
		Configured:       settings.Endpoint != "" && settings.Bucket != "" && settings.Region != "" && settings.AccessKey != "" && settings.SecretKey != "",
	}
}

func GetRawUploadSettingsView() RawUploadSettingsView {
	return rawUploadSettingsView(loadRawUploadSettings())
}

func ValidateRawUploadSettings(settings RawUploadSettings) error {
	if settings.Endpoint == "" {
		return errors.New("S3 endpoint is required")
	}
	if settings.Endpoint != strings.TrimSpace(settings.Endpoint) {
		return errors.New("S3 endpoint must not contain surrounding whitespace")
	}
	endpoint, err := url.Parse(settings.Endpoint)
	if err != nil || endpoint == nil || endpoint.Host == "" || endpoint.User != nil || endpoint.Opaque != "" {
		return errors.New("S3 endpoint must be an absolute URL without userinfo")
	}
	if endpoint.Scheme != "http" && endpoint.Scheme != "https" {
		return errors.New("S3 endpoint must use http or https")
	}
	if endpoint.RawQuery != "" || endpoint.ForceQuery || endpoint.Fragment != "" {
		return errors.New("S3 endpoint must not contain a query or fragment")
	}
	if settings.Bucket == "" {
		return errors.New("S3 bucket is required")
	}
	if !rawUploadBucketPattern.MatchString(settings.Bucket) || strings.Contains(settings.Bucket, "..") || net.ParseIP(settings.Bucket) != nil {
		return errors.New("S3 bucket syntax is invalid")
	}
	if settings.Region == "" {
		return errors.New("S3 region is required")
	}
	if !rawUploadRegionPattern.MatchString(settings.Region) {
		return errors.New("S3 region syntax is invalid")
	}
	if err := validateRawUploadCredential("access key", settings.AccessKey, 256); err != nil {
		return err
	}
	if err := validateRawUploadCredential("secret key", settings.SecretKey, 1024); err != nil {
		return err
	}
	if settings.Prefix != "" {
		if settings.Prefix != strings.TrimSpace(settings.Prefix) || len(settings.Prefix) > 512 ||
			strings.HasPrefix(settings.Prefix, "/") || strings.Contains(settings.Prefix, "\\") {
			return errors.New("S3 prefix syntax is invalid")
		}
		for part := range strings.SplitSeq(settings.Prefix, "/") {
			if part == "." || part == ".." {
				return errors.New("S3 prefix must not contain dot segments")
			}
		}
		for _, character := range settings.Prefix {
			if unicode.IsControl(character) {
				return errors.New("S3 prefix must not contain control characters")
			}
		}
	}
	return nil
}

func validateRawUploadCredential(name, value string, maxLength int) error {
	if value == "" {
		return fmt.Errorf("S3 %s is required", name)
	}
	if value != strings.TrimSpace(value) || len(value) > maxLength {
		return fmt.Errorf("S3 %s syntax is invalid", name)
	}
	for _, character := range value {
		if unicode.IsControl(character) {
			return fmt.Errorf("S3 %s syntax is invalid", name)
		}
	}
	return nil
}

func SaveRawUploadSettings(settings RawUploadSettings) (RawUploadSettingsView, error) {
	existing := loadRawUploadSettings()
	if settings.SecretKey == "" {
		settings.SecretKey = existing.SecretKey
	}
	if err := ValidateRawUploadSettings(settings); err != nil {
		return RawUploadSettingsView{}, err
	}
	payload, err := common.Marshal(settings)
	if err != nil {
		return RawUploadSettingsView{}, err
	}
	if model.DB != nil {
		if err := model.UpdateOption(RawUploadSettingsOptionKey, string(payload)); err != nil {
			return RawUploadSettingsView{}, err
		}
	} else {
		common.OptionMapRWMutex.Lock()
		if common.OptionMap == nil {
			common.OptionMap = make(map[string]string)
		}
		common.OptionMap[RawUploadSettingsOptionKey] = string(payload)
		common.OptionMapRWMutex.Unlock()
	}
	return rawUploadSettingsView(settings), nil
}

func loadRawUploadIndexLocked() error {
	if rawUploadStore.loaded {
		return nil
	}
	data, err := os.ReadFile(rawUploadIndexPath())
	if errors.Is(err, os.ErrNotExist) {
		rawUploadStore.loaded = true
		return nil
	}
	if err != nil {
		return err
	}
	var chunks map[string]RawUploadChunk
	if err := common.Unmarshal(data, &chunks); err != nil {
		return err
	}
	for id, chunk := range chunks {
		if !validTraceID(id) || chunk.ID != id {
			continue
		}
		rawUploadStore.chunks[id] = chunk
	}
	rawUploadStore.loaded = true
	return nil
}

func saveRawUploadIndexLocked() error {
	if err := ensureRawUploadDir(); err != nil {
		return err
	}
	data, err := common.Marshal(rawUploadStore.chunks)
	if err != nil {
		return err
	}
	return writeAtomic(rawUploadIndexPath(), data, 0o600)
}

func cloneRawUploadChunk(chunk RawUploadChunk) RawUploadChunk {
	if chunk.UploadedAt != nil {
		uploadedAt := *chunk.UploadedAt
		chunk.UploadedAt = &uploadedAt
	}
	return chunk
}

func rawUploadStatusList() []RawUploadChunk {
	chunks := make([]RawUploadChunk, 0, len(rawUploadStore.chunks))
	for _, chunk := range rawUploadStore.chunks {
		if chunk.Status == RawUploadStatusDeleted {
			continue
		}
		chunks = append(chunks, cloneRawUploadChunk(chunk))
	}
	sort.Slice(chunks, func(i, j int) bool {
		if chunks[i].Date != chunks[j].Date {
			return chunks[i].Date > chunks[j].Date
		}
		if chunks[i].Model != chunks[j].Model {
			return chunks[i].Model < chunks[j].Model
		}
		if !chunks[i].CreatedAt.Equal(chunks[j].CreatedAt) {
			return chunks[i].CreatedAt.Before(chunks[j].CreatedAt)
		}
		return chunks[i].ID < chunks[j].ID
	})
	return chunks
}

func rawUploadSummaryLocked() RawUploadSummary {
	summary := RawUploadSummary{}
	for _, chunk := range rawUploadStore.chunks {
		switch chunk.Status {
		case RawUploadStatusReady:
			summary.ReadyChunks++
		case RawUploadStatusUploaded:
			summary.UploadedChunks++
		}
	}
	rawStore.Lock()
	if err := loadRawIndexLocked(); err == nil {
		for _, item := range rawStore.summaries {
			if item.UploadedAt != nil {
				summary.UploadedRecords++
				summary.UploadedSize += item.Size
				continue
			}
			if item.UploadChunk == "" {
				summary.UnexportedRecords++
				summary.UnexportedSize += item.Size
			}
		}
	}
	rawStore.Unlock()
	return summary
}

func GetRawUploadStatus() (RawUploadStatus, error) {
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return RawUploadStatus{}, err
	}
	settings := loadRawUploadSettings()
	chunks := rawUploadStatusList()
	for index := range chunks {
		chunks[index].S3Key = rawUploadChunkObjectKey(settings, chunks[index])
		chunks[index].S3URI = rawUploadS3URI(settings.Bucket, chunks[index].S3Key)
	}
	return RawUploadStatus{
		Settings: rawUploadSettingsView(settings),
		Chunks:   chunks,
		Summary:  rawUploadSummaryLocked(),
	}, nil
}

func rawUploadModel(item RawSummary) string {
	model := strings.TrimSpace(item.Model)
	if model == "" {
		model = strings.TrimSpace(item.UpstreamModel)
	}
	if model == "" {
		model = "unknown"
	}
	return model
}

func rawUploadDate(item RawSummary) string {
	at := item.RequestStartedAt
	if at.IsZero() {
		at = item.CreatedAt
	}
	return at.In(beijingLocation).Format("2006-01-02")
}

func rawUploadSafeSegment(value string) string {
	value = strings.TrimSpace(value)
	var builder strings.Builder
	for _, character := range value {
		switch {
		case character == '/' || character == '\\' || unicode.IsControl(character):
			builder.WriteByte('_')
		default:
			builder.WriteRune(character)
		}
	}
	segment := strings.Trim(builder.String(), ". ")
	if segment == "" || segment == "." || segment == ".." {
		segment = "unknown"
	}
	if len(segment) > 200 {
		segment = segment[:200]
	}
	return segment
}

func rawUploadS3Key(prefix, date, modelSegment, fileName string) string {
	prefix = strings.Trim(prefix, "/")
	if prefix == "" {
		return date + "/" + modelSegment + "/" + fileName
	}
	return prefix + "/" + date + "/" + modelSegment + "/" + fileName
}

func rawUploadS3URI(bucket, key string) string {
	return "s3://" + bucket + "/" + key
}

func rawUploadChunkObjectKey(settings RawUploadSettings, chunk RawUploadChunk) string {
	return rawUploadS3Key(settings.Prefix, chunk.Date, rawUploadSafeSegment(chunk.Model), chunk.FileName)
}

func rawUploadChunkPath(chunk RawUploadChunk) string {
	return filepath.Join(rawUploadDir(), chunk.Date, rawUploadSafeSegment(chunk.Model), chunk.FileName)
}

func rawUploadNextFileName(date, model string, used map[string]bool, now time.Time) string {
	modelSegment := rawUploadSafeSegment(model)
	base := modelSegment + "-" + date + ".jsonl"
	if len(used) == 0 && !used[base] {
		used[base] = true
		return base
	}
	stamp := now.In(beijingLocation).Format("150405")
	candidate := modelSegment + "-" + date + "-" + stamp + ".jsonl"
	if !used[candidate] {
		used[candidate] = true
		return candidate
	}
	for index := 2; ; index++ {
		candidate = fmt.Sprintf("%s-%s-%s-%d.jsonl", modelSegment, date, stamp, index)
		if !used[candidate] {
			used[candidate] = true
			return candidate
		}
	}
}

func rawUploadReadRecordLine(id string) ([]byte, error) {
	file, err := os.Open(filepath.Join(RawDirectory(), id+".json"))
	if err != nil {
		return nil, err
	}
	var record RawRecord
	decodeErr := common.DecodeJsonBody(file, &record)
	closeErr := file.Close()
	if decodeErr != nil {
		return nil, decodeErr
	}
	if closeErr != nil {
		return nil, closeErr
	}
	if record.ID != id {
		return nil, errors.New("raw record ID mismatch")
	}
	data, err := common.Marshal(&record)
	if err != nil {
		return nil, err
	}
	return data, nil
}

type rawUploadGroup struct {
	date  string
	model string
	items []RawSummary
}

type rawUploadPendingChunk struct {
	chunk     RawUploadChunk
	recordIDs []string
	tempPath  string
	file      *os.File
	writer    *bufio.Writer
}

func (pending *rawUploadPendingChunk) closeFile() error {
	if pending.writer != nil {
		if err := pending.writer.Flush(); err != nil {
			return err
		}
	}
	if pending.file != nil {
		if err := pending.file.Close(); err != nil {
			return err
		}
	}
	return nil
}

func (pending *rawUploadPendingChunk) abort() {
	_ = pending.closeFile()
	if pending.tempPath != "" {
		_ = os.Remove(pending.tempPath)
	}
}

func rawUploadStartPending(date, model, modelSegment string, used map[string]bool, settings RawUploadSettings, now time.Time) (*rawUploadPendingChunk, error) {
	fileName := rawUploadNextFileName(date, model, used, now)
	dir := filepath.Join(rawUploadDir(), date, modelSegment)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	temp, err := os.CreateTemp(dir, ".raw-upload-*.tmp")
	if err != nil {
		return nil, err
	}
	if err := temp.Chmod(0o600); err != nil {
		_ = temp.Close()
		_ = os.Remove(temp.Name())
		return nil, err
	}
	s3Key := rawUploadS3Key(settings.Prefix, date, modelSegment, fileName)
	pending := &rawUploadPendingChunk{
		chunk: RawUploadChunk{
			ID:        uuid.NewString(),
			Date:      date,
			Model:     model,
			FileName:  fileName,
			S3Key:     s3Key,
			S3URI:     rawUploadS3URI(settings.Bucket, s3Key),
			Status:    RawUploadStatusReady,
			CreatedAt: now,
		},
		tempPath: temp.Name(),
		file:     temp,
		writer:   bufio.NewWriterSize(temp, 256<<10),
	}
	return pending, nil
}

func (pending *rawUploadPendingChunk) finish() (RawUploadChunk, error) {
	if err := pending.closeFile(); err != nil {
		pending.abort()
		return RawUploadChunk{}, err
	}
	finalPath := rawUploadChunkPath(pending.chunk)
	if err := os.Rename(pending.tempPath, finalPath); err != nil {
		pending.abort()
		return RawUploadChunk{}, err
	}
	pending.tempPath = ""
	pending.file = nil
	pending.writer = nil
	return pending.chunk, nil
}

func PrepareRawUpload(includeCurrentDay bool) (RawUploadPrepareResult, error) {
	rawUploadPrepareMu.Lock()
	defer rawUploadPrepareMu.Unlock()

	rawUploadStore.Lock()
	if err := loadRawUploadIndexLocked(); err != nil {
		rawUploadStore.Unlock()
		return RawUploadPrepareResult{}, err
	}
	settings := loadRawUploadSettings()
	usedNames := make(map[string]map[string]bool)
	for _, chunk := range rawUploadStore.chunks {
		key := chunk.Date + "\x00" + chunk.Model
		if usedNames[key] == nil {
			usedNames[key] = make(map[string]bool)
		}
		usedNames[key][chunk.FileName] = true
	}
	rawUploadStore.Unlock()

	now := time.Now().UTC()
	today := now.In(beijingLocation).Format("2006-01-02")

	rawStore.Lock()
	if err := loadRawIndexLocked(); err != nil {
		rawStore.Unlock()
		return RawUploadPrepareResult{}, err
	}
	groupsByKey := make(map[string]*rawUploadGroup)
	for _, item := range rawStore.summaries {
		if item.UploadedAt != nil || item.UploadChunk != "" {
			continue
		}
		date := rawUploadDate(item)
		model := rawUploadModel(item)
		key := date + "\x00" + model
		group := groupsByKey[key]
		if group == nil {
			group = &rawUploadGroup{date: date, model: model}
			groupsByKey[key] = group
		}
		group.items = append(group.items, item)
	}
	rawStore.Unlock()

	groups := make([]*rawUploadGroup, 0, len(groupsByKey))
	for _, group := range groupsByKey {
		groups = append(groups, group)
	}
	sort.Slice(groups, func(i, j int) bool {
		if groups[i].date != groups[j].date {
			return groups[i].date < groups[j].date
		}
		return groups[i].model < groups[j].model
	})

	created := make([]RawUploadChunk, 0)
	createdIDs := make(map[string][]string)
	createdPaths := make([]string, 0)
	cleanup := func() {
		for _, path := range createdPaths {
			_ = os.Remove(path)
		}
	}
	fail := func(err error) (RawUploadPrepareResult, error) {
		cleanup()
		return RawUploadPrepareResult{}, err
	}

	for _, group := range groups {
		sort.Slice(group.items, func(i, j int) bool {
			if group.items[i].CreatedAt.Equal(group.items[j].CreatedAt) {
				return group.items[i].ID < group.items[j].ID
			}
			return group.items[i].CreatedAt.Before(group.items[j].CreatedAt)
		})
		modelSegment := rawUploadSafeSegment(group.model)
		used := usedNames[group.date+"\x00"+group.model]
		if used == nil {
			used = make(map[string]bool)
			usedNames[group.date+"\x00"+group.model] = used
		}
		var pending *rawUploadPendingChunk
		seal := func() error {
			if pending == nil || pending.chunk.Records == 0 {
				if pending != nil {
					pending.abort()
					pending = nil
				}
				return nil
			}
			chunk, err := pending.finish()
			if err != nil {
				return err
			}
			created = append(created, chunk)
			createdIDs[chunk.ID] = append([]string(nil), pending.recordIDs...)
			createdPaths = append(createdPaths, rawUploadChunkPath(chunk))
			pending = nil
			return nil
		}
		for _, item := range group.items {
			line, err := rawUploadReadRecordLine(item.ID)
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			if err != nil {
				if pending != nil {
					pending.abort()
				}
				return fail(err)
			}
			lineSize := int64(len(line) + 1)
			if pending != nil && pending.chunk.Size > 0 && pending.chunk.Size+lineSize > rawUploadChunkBytes {
				if err := seal(); err != nil {
					return fail(err)
				}
			}
			if pending == nil {
				pending, err = rawUploadStartPending(group.date, group.model, modelSegment, used, settings, now)
				if err != nil {
					return fail(err)
				}
			}
			if _, err := pending.writer.Write(line); err != nil {
				pending.abort()
				return fail(err)
			}
			if err := pending.writer.WriteByte('\n'); err != nil {
				pending.abort()
				return fail(err)
			}
			pending.chunk.Size += lineSize
			pending.chunk.Records++
			pending.recordIDs = append(pending.recordIDs, item.ID)
		}
		if pending != nil {
			if !includeCurrentDay && group.date == today && pending.chunk.Size < rawUploadChunkBytes {
				pending.abort()
				pending = nil
			} else if err := seal(); err != nil {
				return fail(err)
			}
		}
	}

	if len(created) == 0 {
		return RawUploadPrepareResult{Created: 0, Chunks: []RawUploadChunk{}}, nil
	}

	rawStore.Lock()
	if err := loadRawIndexLocked(); err != nil {
		rawStore.Unlock()
		return fail(err)
	}
	previousSummaries := make(map[string]RawSummary)
	for _, chunk := range created {
		for _, id := range createdIDs[chunk.ID] {
			summary, ok := rawStore.summaries[id]
			if !ok || summary.UploadedAt != nil || summary.UploadChunk != "" {
				continue
			}
			previousSummaries[id] = summary
			summary.UploadChunk = chunk.ID
			rawStore.summaries[id] = summary
		}
	}
	if err := saveRawIndexLocked(); err != nil {
		for id, summary := range previousSummaries {
			rawStore.summaries[id] = summary
		}
		rawStore.Unlock()
		return fail(err)
	}
	rawStore.Unlock()

	rawUploadStore.Lock()
	if err := loadRawUploadIndexLocked(); err != nil {
		rawUploadStore.Unlock()
		restoreRawUploadSummaries(previousSummaries)
		return fail(err)
	}
	for _, chunk := range created {
		rawUploadStore.chunks[chunk.ID] = chunk
	}
	if err := saveRawUploadIndexLocked(); err != nil {
		for _, chunk := range created {
			delete(rawUploadStore.chunks, chunk.ID)
		}
		rawUploadStore.Unlock()
		restoreRawUploadSummaries(previousSummaries)
		return fail(err)
	}
	rawUploadStore.Unlock()
	return RawUploadPrepareResult{Created: len(created), Chunks: created}, nil
}

func restoreRawUploadSummaries(previous map[string]RawSummary) {
	if len(previous) == 0 {
		return
	}
	rawStore.Lock()
	defer rawStore.Unlock()
	for id, summary := range previous {
		rawStore.summaries[id] = summary
	}
	_ = saveRawIndexLocked()
}

func rawUploadChunkByIDLocked(id string) (RawUploadChunk, bool) {
	if !validTraceID(id) {
		return RawUploadChunk{}, false
	}
	chunk, ok := rawUploadStore.chunks[id]
	if !ok {
		return RawUploadChunk{}, false
	}
	return cloneRawUploadChunk(chunk), true
}

func rawUploadMarkUploading(id string) (RawUploadChunk, error) {
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return RawUploadChunk{}, err
	}
	chunk, ok := rawUploadChunkByIDLocked(id)
	if !ok {
		return RawUploadChunk{}, os.ErrNotExist
	}
	if chunk.Status != RawUploadStatusReady {
		return RawUploadChunk{}, fmt.Errorf("raw upload chunk is not ready: %s", chunk.Status)
	}
	previous := chunk
	chunk.Status = RawUploadStatusUploading
	chunk.Error = ""
	rawUploadStore.chunks[id] = chunk
	if err := saveRawUploadIndexLocked(); err != nil {
		rawUploadStore.chunks[id] = previous
		return RawUploadChunk{}, err
	}
	return cloneRawUploadChunk(chunk), nil
}

func rawUploadMarkFailed(id string, uploadErr error) {
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return
	}
	chunk, ok := rawUploadStore.chunks[id]
	if !ok || chunk.Status != RawUploadStatusUploading {
		return
	}
	chunk.Status = RawUploadStatusReady
	if uploadErr != nil {
		chunk.Error = uploadErr.Error()
	}
	rawUploadStore.chunks[id] = chunk
	_ = saveRawUploadIndexLocked()
}

func rawUploadMarkUploaded(chunk RawUploadChunk, uploadedAt time.Time) (RawUploadChunk, error) {
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return RawUploadChunk{}, err
	}
	current, ok := rawUploadStore.chunks[chunk.ID]
	if !ok {
		return RawUploadChunk{}, os.ErrNotExist
	}
	previous := current
	settings := loadRawUploadSettings()
	current.Status = RawUploadStatusUploaded
	current.Error = ""
	current.UploadedAt = &uploadedAt
	current.S3Key = rawUploadChunkObjectKey(settings, current)
	current.S3URI = rawUploadS3URI(settings.Bucket, current.S3Key)
	rawUploadStore.chunks[chunk.ID] = current
	if err := saveRawUploadIndexLocked(); err != nil {
		rawUploadStore.chunks[chunk.ID] = previous
		return RawUploadChunk{}, err
	}

	rawStore.Lock()
	defer rawStore.Unlock()
	if err := loadRawIndexLocked(); err != nil {
		rawUploadStore.chunks[chunk.ID] = previous
		_ = saveRawUploadIndexLocked()
		return RawUploadChunk{}, err
	}
	changed := make(map[string]RawSummary)
	for id, summary := range rawStore.summaries {
		if summary.UploadChunk != chunk.ID || summary.UploadedAt != nil {
			continue
		}
		changed[id] = summary
		summary.UploadedAt = &uploadedAt
		summary.UploadFile = current.S3Key
		rawStore.summaries[id] = summary
	}
	if len(changed) > 0 {
		if err := saveRawIndexLocked(); err != nil {
			for id, summary := range changed {
				rawStore.summaries[id] = summary
			}
			rawUploadStore.chunks[chunk.ID] = previous
			_ = saveRawUploadIndexLocked()
			return RawUploadChunk{}, err
		}
	}
	return cloneRawUploadChunk(current), nil
}

func rawUploadS3Client(settings RawUploadSettings) *s3.Client {
	cfg := aws.Config{
		Region:      settings.Region,
		Credentials: credentials.NewStaticCredentialsProvider(settings.AccessKey, settings.SecretKey, ""),
	}
	endpoint, _ := url.Parse(settings.Endpoint)
	usePathStyle := endpoint != nil && !strings.HasSuffix(strings.ToLower(endpoint.Hostname()), "amazonaws.com")
	return s3.NewFromConfig(cfg, func(options *s3.Options) {
		if settings.Endpoint != "" {
			options.BaseEndpoint = aws.String(settings.Endpoint)
		}
		options.UsePathStyle = usePathStyle
	})
}

func rawUploadChunkInState(ctx context.Context, id string) (RawUploadChunk, error) {
	rawUploadStore.Lock()
	if err := loadRawUploadIndexLocked(); err != nil {
		rawUploadStore.Unlock()
		return RawUploadChunk{}, err
	}
	chunk, ok := rawUploadChunkByIDLocked(id)
	rawUploadStore.Unlock()
	if !ok {
		return RawUploadChunk{}, os.ErrNotExist
	}
	settings := loadRawUploadSettings()
	if err := ValidateRawUploadSettings(settings); err != nil {
		configErr := fmt.Errorf("raw upload settings are not configured: %w", err)
		rawUploadMarkFailed(id, configErr)
		return RawUploadChunk{}, configErr
	}
	chunk.S3Key = rawUploadChunkObjectKey(settings, chunk)
	chunk.S3URI = rawUploadS3URI(settings.Bucket, chunk.S3Key)
	path := rawUploadChunkPath(chunk)
	file, err := os.Open(path)
	if err != nil {
		rawUploadMarkFailed(id, err)
		return RawUploadChunk{}, err
	}
	defer file.Close()
	client := rawUploadS3Client(settings)
	uploader := manager.NewUploader(client, func(u *manager.Uploader) {
		u.PartSize = 64 << 20
		u.Concurrency = 2
		u.LeavePartsOnError = false
	})
	_, err = uploader.Upload(ctx, &s3.PutObjectInput{
		Bucket: aws.String(settings.Bucket),
		Key:    aws.String(chunk.S3Key),
		Body:   file,
	})
	if err != nil {
		rawUploadMarkFailed(id, err)
		return RawUploadChunk{}, err
	}
	uploaded, err := rawUploadMarkUploaded(chunk, time.Now().UTC())
	if err != nil {
		rawUploadMarkFailed(id, err)
		return RawUploadChunk{}, err
	}
	return uploaded, nil
}

func UploadRawChunk(ctx context.Context, id string) (RawUploadChunk, error) {
	if _, err := rawUploadMarkUploading(id); err != nil {
		return RawUploadChunk{}, err
	}
	return rawUploadChunkInState(ctx, id)
}

func StartRawUploadChunk(id string) (RawUploadChunk, error) {
	chunk, err := rawUploadMarkUploading(id)
	if err != nil {
		return RawUploadChunk{}, err
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), rawUploadTimeout)
		defer cancel()
		if _, err := rawUploadChunkInState(ctx, id); err != nil {
			common.SysError(common.LogText("failed to upload rawdata chunk %s: %v", id, err))
		}
	}()
	return chunk, nil
}

func DeleteUploadedRawData() (RawUploadDeleteResult, error) {
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return RawUploadDeleteResult{}, err
	}
	result := RawUploadDeleteResult{}
	rawStore.Lock()
	if err := loadRawIndexLocked(); err != nil {
		rawStore.Unlock()
		return RawUploadDeleteResult{}, err
	}
	rawIndexChanged := false
	for id, summary := range rawStore.summaries {
		if summary.UploadedAt == nil {
			continue
		}
		if err := os.Remove(filepath.Join(RawDirectory(), id+".json")); err != nil && !errors.Is(err, os.ErrNotExist) {
			result.Failed++
			continue
		}
		result.Deleted++
		result.Size += summary.Size
		delete(rawStore.summaries, id)
		rawIndexChanged = true
	}
	if rawIndexChanged {
		if err := saveRawIndexLocked(); err != nil {
			rawStore.Unlock()
			return RawUploadDeleteResult{}, err
		}
	}
	rawStore.Unlock()

	uploadIndexChanged := false
	for id, chunk := range rawUploadStore.chunks {
		if chunk.Status != RawUploadStatusUploaded {
			continue
		}
		if err := os.Remove(rawUploadChunkPath(chunk)); err != nil && !errors.Is(err, os.ErrNotExist) {
			result.Failed++
			continue
		}
		chunk.Status = RawUploadStatusDeleted
		rawUploadStore.chunks[id] = chunk
		result.DeletedChunks++
		uploadIndexChanged = true
	}
	if uploadIndexChanged {
		if err := saveRawUploadIndexLocked(); err != nil {
			return RawUploadDeleteResult{}, err
		}
	}
	return result, nil
}

func StartRawUploadTask() {
	rawUploadTaskOnce.Do(func() {
		go func() {
			ticker := time.NewTicker(10 * time.Minute)
			defer ticker.Stop()
			for range ticker.C {
				settings := loadRawUploadSettings()
				if ValidateRawUploadSettings(settings) != nil {
					continue
				}
				if _, err := PrepareRawUpload(false); err != nil {
					common.SysError(common.LogText("failed to prepare rawdata upload chunks: %v", err))
				}
			}
		}()
	})
}
