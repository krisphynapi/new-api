package conversationtrace

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/feature/s3/manager"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/google/uuid"
	"golang.org/x/net/proxy"
)

const (
	RawUploadSettingsOptionKey = "conversation_raw_upload_setting"

	RawUploadStatusReady     = "ready"
	RawUploadStatusUploading = "uploading"
	RawUploadStatusUploaded  = "uploaded"
	RawUploadStatusDeleted   = "deleted"

	rawUploadIndexName        = "index.json"
	rawUploadPrepareStateName = "prepare.json"
	rawUploadDirName          = "upload"

	rawUploadEndpointEnv  = "CONVERSATION_RAW_UPLOAD_S3_ENDPOINT"
	rawUploadBucketEnv    = "CONVERSATION_RAW_UPLOAD_S3_BUCKET"
	rawUploadRegionEnv    = "CONVERSATION_RAW_UPLOAD_S3_REGION"
	rawUploadPrefixEnv    = "CONVERSATION_RAW_UPLOAD_S3_PREFIX"
	rawUploadAccessKeyEnv = "CONVERSATION_RAW_UPLOAD_S3_ACCESS_KEY"
	rawUploadSecretKeyEnv = "CONVERSATION_RAW_UPLOAD_S3_SECRET_KEY"
	rawUploadProxyEnv     = "CONVERSATION_RAW_UPLOAD_S3_PROXY"
)

var (
	rawUploadChunkBytes int64 = 10 << 30
	rawUploadTimeout          = 6 * time.Hour

	rawUploadDownloadTokenTTL = 5 * time.Minute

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
	Proxy     string `json:"proxy,omitempty"`
}

type RawUploadSettingsView struct {
	Endpoint         string `json:"endpoint"`
	Bucket           string `json:"bucket"`
	Region           string `json:"region"`
	Prefix           string `json:"prefix"`
	AccessKey        string `json:"access_key"`
	Proxy            string `json:"proxy,omitempty"`
	SecretConfigured bool   `json:"secret_configured"`
	Configured       bool   `json:"configured"`
}

type RawUploadChunk struct {
	ID            string     `json:"id"`
	Date          string     `json:"date"`
	Model         string     `json:"model"`
	FileName      string     `json:"file_name"`
	S3Key         string     `json:"s3_key"`
	S3URI         string     `json:"s3_uri"`
	Size          int64      `json:"size"`
	Records       int        `json:"records"`
	Status        string     `json:"status"`
	Error         string     `json:"error,omitempty"`
	UploadedBytes int64      `json:"uploaded_bytes,omitempty"`
	UploadingAt   *time.Time `json:"uploading_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
	UploadedAt    *time.Time `json:"uploaded_at,omitempty"`
	ArchiveStatus string     `json:"archive_status,omitempty"`
	ArchivePath   string     `json:"archive_path,omitempty"`
	ArchiveSize   int64      `json:"archive_size,omitempty"`
	ArchiveSHA256 string     `json:"archive_sha256,omitempty"`
	ArchiveError  string     `json:"archive_error,omitempty"`
}

type RawUploadSummary struct {
	UnexportedRecords int   `json:"unexported_records"`
	UnexportedSize    int64 `json:"unexported_size"`
	UploadedRecords   int   `json:"uploaded_records"`
	UploadedSize      int64 `json:"uploaded_size"`
	ReadyChunks       int   `json:"ready_chunks"`
	UploadedChunks    int   `json:"uploaded_chunks"`
}

type RawUploadPrepareStatus struct {
	Running          bool       `json:"running"`
	StartedAt        *time.Time `json:"started_at,omitempty"`
	FinishedAt       *time.Time `json:"finished_at,omitempty"`
	TotalRecords     int        `json:"total_records"`
	ProcessedRecords int        `json:"processed_records"`
	TotalBytes       int64      `json:"total_bytes"`
	ProcessedBytes   int64      `json:"processed_bytes"`
	Created          int        `json:"created"`
	MissingRecords   int        `json:"missing_records,omitempty"`
	Error            string     `json:"error,omitempty"`
}

type RawUploadStatus struct {
	Settings RawUploadSettingsView  `json:"settings"`
	Chunks   []RawUploadChunk       `json:"chunks"`
	Summary  RawUploadSummary       `json:"summary"`
	Prepare  RawUploadPrepareStatus `json:"prepare"`
	Archive  RawUploadArchiveStatus `json:"archive"`
	Metrics  RawTransferMetrics     `json:"metrics,omitempty"`
}

type RawUploadPrepareResult struct {
	Created        int              `json:"created"`
	Chunks         []RawUploadChunk `json:"chunks"`
	MissingRecords int              `json:"missing_records,omitempty"`
}

type RawUploadDeleteResult struct {
	Deleted       int   `json:"deleted"`
	Size          int64 `json:"size"`
	DeletedChunks int   `json:"deleted_chunks"`
	Failed        int   `json:"failed"`
}

type RawUploadDeleteGeneratedResult struct {
	DeletedChunks int   `json:"deleted_chunks"`
	Records       int   `json:"records"`
	Size          int64 `json:"size"`
	Failed        int   `json:"failed"`
}

var rawUploadStore = struct {
	*rawDataMutex
	loaded    bool
	indexPath string
	stamp     rawIndexStamp
	chunks    map[string]RawUploadChunk
}{rawDataMutex: newRawDataMutex("upload-index.lock"), chunks: make(map[string]RawUploadChunk)}

var (
	rawUploadTaskOnce     sync.Once
	rawUploadPrepareMu    = newRawDataMutex("raw-prepare.lock")
	rawUploadPrepareState = struct {
		sync.Mutex
		loaded bool
		status RawUploadPrepareStatus
	}{}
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
	fill(&settings.Proxy, rawUploadProxyEnv)
	return settings
}

func rawUploadSettingsView(settings RawUploadSettings) RawUploadSettingsView {
	return RawUploadSettingsView{
		Endpoint:         settings.Endpoint,
		Bucket:           settings.Bucket,
		Region:           settings.Region,
		Prefix:           settings.Prefix,
		AccessKey:        settings.AccessKey,
		Proxy:            settings.Proxy,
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
	if err := validateRawUploadProxy(settings.Proxy); err != nil {
		return err
	}
	return nil
}

func validateRawUploadProxy(raw string) error {
	if raw == "" {
		return nil
	}
	if raw != strings.TrimSpace(raw) {
		return errors.New("S3 proxy must not contain surrounding whitespace")
	}
	for _, character := range raw {
		if unicode.IsControl(character) {
			return errors.New("S3 proxy must not contain control characters")
		}
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed == nil || parsed.Host == "" || parsed.Opaque != "" {
		return errors.New("S3 proxy must be an absolute URL with a host")
	}
	switch strings.ToLower(parsed.Scheme) {
	case "http", "https", "socks5", "socks5h":
	default:
		return errors.New("S3 proxy must use http, https, socks5 or socks5h")
	}
	if parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" {
		return errors.New("S3 proxy must not contain a query or fragment")
	}
	if parsed.Path != "" && parsed.Path != "/" {
		return errors.New("S3 proxy must not contain a path")
	}
	if parsed.Hostname() == "" {
		return errors.New("S3 proxy must include a host")
	}
	port := parsed.Port()
	if port == "" {
		return errors.New("S3 proxy must include a port")
	}
	portNumber, err := strconv.Atoi(port)
	if err != nil || portNumber < 1 || portNumber > 65535 {
		return errors.New("S3 proxy port is invalid")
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
	invalidateRawS3InventoryCache()
	return rawUploadSettingsView(settings), nil
}

// rawUploadBackfillChunkIDPattern matches the stable chunk IDs generated by S3
// reconciliation: "s3-" plus the first 16 lowercase hex characters of the
// object key SHA-256. These IDs are persisted in the upload index and must
// survive a process reload, so they are accepted alongside ordinary UUIDs.
var rawUploadBackfillChunkIDPattern = regexp.MustCompile(`^s3-[0-9a-f]{16}$`)

// validRawUploadChunkID reports whether id is an ordinary UUID chunk ID or an
// S3-reconciliation backfill ID.
func validRawUploadChunkID(id string) bool {
	return validTraceID(id) || rawUploadBackfillChunkIDPattern.MatchString(id)
}

func loadRawUploadIndexLocked() error {
	path := rawUploadIndexPath()
	stamp, err := readRawIndexStamp(path)
	if err != nil {
		return err
	}
	if rawUploadStore.loaded && rawUploadStore.indexPath == path && rawUploadStore.stamp.matches(stamp) {
		return nil
	}
	if !stamp.exists {
		rawUploadStore.chunks = make(map[string]RawUploadChunk)
		rawUploadStore.loaded = true
		rawUploadStore.indexPath = path
		rawUploadStore.stamp = stamp
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var chunks map[string]RawUploadChunk
	if err := common.Unmarshal(data, &chunks); err != nil {
		return err
	}
	next := make(map[string]RawUploadChunk, len(chunks))
	for id, chunk := range chunks {
		if !validRawUploadChunkID(id) || chunk.ID != id {
			continue
		}
		next[id] = chunk
	}
	rawUploadStore.chunks = next
	rawUploadStore.loaded = true
	rawUploadStore.indexPath = path
	rawUploadStore.stamp = stamp
	return nil
}

func saveRawUploadIndexLocked() error {
	if err := ensureRawUploadDir(); err != nil {
		return err
	}
	path := rawUploadIndexPath()
	data, err := common.Marshal(rawUploadStore.chunks)
	if err != nil {
		return err
	}
	if err := writeAtomic(path, data, 0o600); err != nil {
		return err
	}
	stamp, err := readRawIndexStamp(path)
	if err != nil {
		return err
	}
	rawUploadStore.indexPath = path
	rawUploadStore.stamp = stamp
	rawUploadStore.loaded = true
	return nil
}

func rawUploadPrepareStatePath() string {
	return filepath.Join(rawUploadDir(), rawUploadPrepareStateName)
}

func cloneRawUploadPrepareStatus(status RawUploadPrepareStatus) RawUploadPrepareStatus {
	if status.StartedAt != nil {
		startedAt := *status.StartedAt
		status.StartedAt = &startedAt
	}
	if status.FinishedAt != nil {
		finishedAt := *status.FinishedAt
		status.FinishedAt = &finishedAt
	}
	return status
}

func loadRawUploadPrepareStateLocked() RawUploadPrepareStatus {
	if !rawUploadPrepareState.loaded {
		data, err := os.ReadFile(rawUploadPrepareStatePath())
		if err == nil {
			_ = common.Unmarshal(data, &rawUploadPrepareState.status)
		}
		rawUploadPrepareState.loaded = true
	}
	status := rawUploadPrepareState.status
	if status.Running && (status.StartedAt == nil || time.Since(*status.StartedAt) > rawUploadTimeout) {
		status.Running = false
		status.Error = "rawdata prepare interrupted"
		finished := time.Now().UTC()
		status.FinishedAt = &finished
		rawUploadPrepareState.status = status
		_ = saveRawUploadPrepareStateLocked()
	}
	return cloneRawUploadPrepareStatus(status)
}

func saveRawUploadPrepareStateLocked() error {
	if err := ensureRawUploadDir(); err != nil {
		return err
	}
	data, err := common.Marshal(rawUploadPrepareState.status)
	if err != nil {
		return err
	}
	return writeAtomic(rawUploadPrepareStatePath(), data, 0o600)
}

func loadRawUploadPrepareStatus() RawUploadPrepareStatus {
	rawUploadPrepareState.Lock()
	defer rawUploadPrepareState.Unlock()
	return loadRawUploadPrepareStateLocked()
}

func rawUploadPrepareIsRunning() bool {
	rawUploadPrepareState.Lock()
	defer rawUploadPrepareState.Unlock()
	return loadRawUploadPrepareStateLocked().Running
}

func cloneRawUploadChunk(chunk RawUploadChunk) RawUploadChunk {
	if chunk.UploadedAt != nil {
		uploadedAt := *chunk.UploadedAt
		chunk.UploadedAt = &uploadedAt
	}
	if chunk.UploadingAt != nil {
		uploadingAt := *chunk.UploadingAt
		chunk.UploadingAt = &uploadingAt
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

// rawUploadReconcileOrphanedLocked clears stale upload markers when chunk
// metadata or local JSONL files were removed outside the service. Caller must
// hold rawUploadStore lock.
func rawUploadReconcileOrphanedLocked() error {
	chunkChanged := false
	for id, chunk := range rawUploadStore.chunks {
		if chunk.Status == RawUploadStatusDeleted {
			continue
		}
		if chunk.Status == RawUploadStatusUploading && (chunk.UploadingAt == nil || time.Since(*chunk.UploadingAt) > rawUploadTimeout) {
			chunk.Status = RawUploadStatusReady
			chunk.Error = "rawdata upload interrupted"
			chunk.UploadedBytes = 0
			chunk.UploadingAt = nil
			rawUploadStore.chunks[id] = chunk
			chunkChanged = true
		}
		path := rawUploadChunkPath(chunk)
		info, err := os.Stat(path)
		if err == nil && info.Mode().IsRegular() {
			continue
		}
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			continue
		}
		if chunk.Status == RawUploadStatusReady {
			delete(rawUploadStore.chunks, id)
		} else {
			chunk.Status = RawUploadStatusDeleted
			chunk.Error = "local JSONL file is missing"
			rawUploadStore.chunks[id] = chunk
		}
		chunkChanged = true
	}
	if chunkChanged {
		if err := saveRawUploadIndexLocked(); err != nil {
			return err
		}
	}
	rawStore.Lock()
	defer rawStore.Unlock()
	if err := loadRawIndexLocked(); err != nil {
		return err
	}
	changed := false
	for id, summary := range rawStore.summaries {
		if summary.UploadChunk == "" && summary.UploadedAt == nil && summary.UploadFile == "" {
			continue
		}
		chunk, ok := rawUploadStore.chunks[summary.UploadChunk]
		if ok && chunk.Status != RawUploadStatusDeleted {
			continue
		}
		// Never discard upload provenance automatically: uploaded raw records
		// stay protected from being re-exported even if chunk metadata was
		// lost. Only unexported assignments return to the pending pool.
		if summary.UploadedAt != nil {
			continue
		}
		summary.UploadChunk = ""
		summary.UploadFile = ""
		rawStore.summaries[id] = summary
		changed = true
	}
	if changed {
		return saveRawIndexLocked()
	}
	return nil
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
	prepare := loadRawUploadPrepareStatus()
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return RawUploadStatus{}, err
	}
	if err := rawUploadReconcileOrphanedLocked(); err != nil {
		return RawUploadStatus{}, err
	}
	settings := loadRawUploadSettings()
	chunks := rawUploadStatusList()
	for index := range chunks {
		uploaded := chunks[index].Status == RawUploadStatusUploaded
		if !uploaded || chunks[index].S3Key == "" {
			chunks[index].S3Key = rawUploadChunkObjectKey(settings, chunks[index])
		}
		if !uploaded || chunks[index].S3URI == "" {
			chunks[index].S3URI = rawUploadS3URI(settings.Bucket, chunks[index].S3Key)
		}
	}
	archive := getRawUploadArchiveStatus(loadRawArchiveConfig())
	return RawUploadStatus{
		Settings: rawUploadSettingsView(settings),
		Chunks:   chunks,
		Summary:  rawUploadSummaryLocked(),
		Prepare:  prepare,
		Archive:  archive,
		Metrics:  buildRawTransferMetrics(prepare, chunks, archive),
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

func rawUploadPruneSmallReadyChunksLocked() error {
	removed := make(map[string]RawUploadChunk)
	for id, chunk := range rawUploadStore.chunks {
		if chunk.Status != RawUploadStatusReady || chunk.Size >= rawUploadChunkBytes {
			continue
		}
		if err := os.Remove(rawUploadChunkPath(chunk)); err != nil && !errors.Is(err, os.ErrNotExist) {
			continue
		}
		delete(rawUploadStore.chunks, id)
		removed[id] = chunk
	}
	if len(removed) == 0 {
		return nil
	}
	if err := saveRawUploadIndexLocked(); err != nil {
		for id, chunk := range removed {
			rawUploadStore.chunks[id] = chunk
		}
		return err
	}
	rawStore.Lock()
	defer rawStore.Unlock()
	if err := loadRawIndexLocked(); err != nil {
		return err
	}
	changed := false
	for id, summary := range rawStore.summaries {
		if _, ok := removed[summary.UploadChunk]; ok {
			summary.UploadChunk = ""
			rawStore.summaries[id] = summary
			changed = true
		}
	}
	if changed {
		return saveRawIndexLocked()
	}
	return nil
}

func PrepareRawUpload(includeCurrentDay bool) (RawUploadPrepareResult, error) {
	rawUploadPrepareMu.Lock()
	defer rawUploadPrepareMu.Unlock()
	return prepareRawUpload(context.Background(), includeCurrentDay, nil)
}

func prepareRawUpload(ctx context.Context, includeCurrentDay bool, progress func(processedRecords int, processedBytes int64, totalRecords int, totalBytes int64, created int)) (RawUploadPrepareResult, error) {
	_ = includeCurrentDay

	rawUploadStore.Lock()
	if err := loadRawUploadIndexLocked(); err != nil {
		rawUploadStore.Unlock()
		return RawUploadPrepareResult{}, err
	}
	if err := rawUploadReconcileOrphanedLocked(); err != nil {
		rawUploadStore.Unlock()
		return RawUploadPrepareResult{}, err
	}
	if err := rawUploadPruneSmallReadyChunksLocked(); err != nil {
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

	rawStore.Lock()
	if err := loadRawIndexLocked(); err != nil {
		rawStore.Unlock()
		return RawUploadPrepareResult{}, err
	}
	groupsByKey := make(map[string]*rawUploadGroup)
	summaryByID := make(map[string]RawSummary)
	for _, item := range rawStore.summaries {
		if item.UploadedAt != nil || item.UploadChunk != "" {
			continue
		}
		summaryByID[item.ID] = item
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
	totalRecords := 0
	var totalBytes int64
	for _, group := range groupsByKey {
		groups = append(groups, group)
		totalRecords += len(group.items)
		for _, item := range group.items {
			totalBytes += item.Size
		}
	}
	sort.Slice(groups, func(i, j int) bool {
		if groups[i].date != groups[j].date {
			return groups[i].date < groups[j].date
		}
		return groups[i].model < groups[j].model
	})
	if progress != nil {
		progress(0, 0, totalRecords, totalBytes, 0)
	}

	now := time.Now().UTC()
	created := make([]RawUploadChunk, 0)
	missingIDs := make([]string, 0)
	leftoversByModel := make(map[string][]RawSummary)
	fail := func(err error) (RawUploadPrepareResult, error) {
		return RawUploadPrepareResult{}, err
	}

	commitChunk := func(chunk RawUploadChunk, ids []string) error {
		rawStore.Lock()
		if err := loadRawIndexLocked(); err != nil {
			rawStore.Unlock()
			return err
		}
		previous := make(map[string]RawSummary)
		for _, id := range ids {
			summary, ok := rawStore.summaries[id]
			if !ok || summary.UploadedAt != nil || summary.UploadChunk != "" {
				continue
			}
			previous[id] = summary
			summary.UploadChunk = chunk.ID
			rawStore.summaries[id] = summary
		}
		if len(previous) > 0 {
			if err := saveRawIndexLocked(); err != nil {
				for id, summary := range previous {
					rawStore.summaries[id] = summary
				}
				rawStore.Unlock()
				return err
			}
		}
		rawStore.Unlock()

		restoreRaw := func() {
			if len(previous) == 0 {
				return
			}
			rawStore.Lock()
			defer rawStore.Unlock()
			if err := loadRawIndexLocked(); err != nil {
				return
			}
			for id, summary := range previous {
				if current, ok := rawStore.summaries[id]; ok && current.UploadChunk == chunk.ID {
					rawStore.summaries[id] = summary
				}
			}
			_ = saveRawIndexLocked()
		}

		rawUploadStore.Lock()
		if err := loadRawUploadIndexLocked(); err != nil {
			rawUploadStore.Unlock()
			restoreRaw()
			return err
		}
		rawUploadStore.chunks[chunk.ID] = chunk
		if err := saveRawUploadIndexLocked(); err != nil {
			delete(rawUploadStore.chunks, chunk.ID)
			rawUploadStore.Unlock()
			restoreRaw()
			return err
		}
		rawUploadStore.Unlock()

		// Each sealed chunk is registered immediately, so its source raw records
		// can be deleted right away instead of waiting for the whole prepare run.
		discardPreparedRawRecords([]RawUploadChunk{chunk}, map[string][]string{chunk.ID: ids})
		return nil
	}

	processedRecords := 0
	var processedBytes int64
	processItems := func(groupDate, model string, items []RawSummary, keepLeftover bool) error {
		if len(items) == 0 {
			return nil
		}
		sort.Slice(items, func(i, j int) bool {
			leftDate, rightDate := rawUploadDate(items[i]), rawUploadDate(items[j])
			if leftDate != rightDate {
				return leftDate < rightDate
			}
			if items[i].CreatedAt.Equal(items[j].CreatedAt) {
				return items[i].ID < items[j].ID
			}
			return items[i].CreatedAt.Before(items[j].CreatedAt)
		})
		modelSegment := rawUploadSafeSegment(model)
		key := groupDate + "\x00" + model
		used := usedNames[key]
		if used == nil {
			used = make(map[string]bool)
			usedNames[key] = used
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
			recordIDs := append([]string(nil), pending.recordIDs...)
			chunk, err := pending.finish()
			if err != nil {
				return err
			}
			if err := commitChunk(chunk, recordIDs); err != nil {
				_ = os.Remove(rawUploadChunkPath(chunk))
				return err
			}
			created = append(created, chunk)
			pending = nil
			return nil
		}
		for _, item := range items {
			if err := ctx.Err(); err != nil {
				if pending != nil {
					pending.abort()
				}
				return err
			}
			line, err := rawUploadReadRecordLine(item.ID)
			if errors.Is(err, os.ErrNotExist) {
				missingIDs = append(missingIDs, item.ID)
				processedRecords++
				processedBytes += item.Size
				if progress != nil {
					progress(processedRecords, processedBytes, totalRecords, totalBytes, len(created))
				}
				continue
			}
			if err != nil {
				if pending != nil {
					pending.abort()
				}
				return err
			}
			if pending == nil {
				pending, err = rawUploadStartPending(groupDate, model, modelSegment, used, settings, now)
				if err != nil {
					return err
				}
			}
			if _, err := pending.writer.Write(line); err != nil {
				pending.abort()
				return err
			}
			if err := pending.writer.WriteByte('\n'); err != nil {
				pending.abort()
				return err
			}
			pending.chunk.Size += int64(len(line) + 1)
			pending.chunk.Records++
			pending.recordIDs = append(pending.recordIDs, item.ID)
			processedRecords++
			processedBytes += item.Size
			if pending.chunk.Size >= rawUploadChunkBytes {
				if err := seal(); err != nil {
					return err
				}
			}
			if progress != nil {
				progress(processedRecords, processedBytes, totalRecords, totalBytes, len(created))
			}
		}
		if pending != nil {
			if keepLeftover {
				for _, id := range pending.recordIDs {
					if summary, ok := summaryByID[id]; ok {
						leftoversByModel[model] = append(leftoversByModel[model], summary)
						processedRecords--
						processedBytes -= summary.Size
					}
				}
				if progress != nil {
					progress(processedRecords, processedBytes, totalRecords, totalBytes, len(created))
				}
			}
			pending.abort()
			pending = nil
		}
		return nil
	}

	for _, group := range groups {
		if err := ctx.Err(); err != nil {
			return fail(err)
		}
		var groupBytes int64
		for _, item := range group.items {
			groupBytes += item.Size
		}
		if groupBytes+int64(len(group.items)) < rawUploadChunkBytes {
			leftoversByModel[group.model] = append(leftoversByModel[group.model], group.items...)
			continue
		}
		if err := processItems(group.date, group.model, group.items, true); err != nil {
			return fail(err)
		}
	}

	// If a model has enough unexported data across dates, combine the
	// remaining per-day leftovers into full chunks so a model that crosses
	// midnight can still reach the 10 GiB threshold.
	models := make([]string, 0, len(leftoversByModel))
	for model := range leftoversByModel {
		models = append(models, model)
	}
	sort.Strings(models)
	for _, model := range models {
		items := leftoversByModel[model]
		var bytes int64
		for _, item := range items {
			bytes += item.Size
		}
		if bytes+int64(len(items)) < rawUploadChunkBytes {
			processedRecords += len(items)
			processedBytes += bytes
			if progress != nil {
				progress(processedRecords, processedBytes, totalRecords, totalBytes, len(created))
			}
			continue
		}
		sort.Slice(items, func(i, j int) bool {
			leftDate, rightDate := rawUploadDate(items[i]), rawUploadDate(items[j])
			if leftDate != rightDate {
				return leftDate < rightDate
			}
			if items[i].CreatedAt.Equal(items[j].CreatedAt) {
				return items[i].ID < items[j].ID
			}
			return items[i].CreatedAt.Before(items[j].CreatedAt)
		})
		groupDate := rawUploadDate(items[0])
		if err := processItems(groupDate, model, items, false); err != nil {
			return fail(err)
		}
	}

	if len(created) == 0 && len(missingIDs) == 0 {
		if progress != nil {
			progress(totalRecords, totalBytes, totalRecords, totalBytes, 0)
		}
		return RawUploadPrepareResult{Created: 0, Chunks: []RawUploadChunk{}}, nil
	}

	if len(missingIDs) > 0 {
		rawStore.Lock()
		if err := loadRawIndexLocked(); err != nil {
			rawStore.Unlock()
			return fail(err)
		}
		changed := false
		for _, id := range missingIDs {
			if _, ok := rawStore.summaries[id]; !ok {
				continue
			}
			delete(rawStore.summaries, id)
			changed = true
		}
		if changed {
			if err := saveRawIndexLocked(); err != nil {
				rawStore.Unlock()
				return fail(err)
			}
		}
		rawStore.Unlock()
	}
	if progress != nil {
		progress(totalRecords, totalBytes, totalRecords, totalBytes, len(created))
	}
	return RawUploadPrepareResult{Created: len(created), Chunks: created, MissingRecords: len(missingIDs)}, nil
}

// discardPreparedRawRecords removes the original raw record files once their
// JSONL chunk has been sealed, saved, and registered in both indexes. The
// JSONL chunk is now the source of truth until it is archived and deleted.
func discardPreparedRawRecords(created []RawUploadChunk, createdIDs map[string][]string) {
	rawStore.Lock()
	defer rawStore.Unlock()
	if err := loadRawIndexLocked(); err != nil {
		common.SysError(common.LogText("failed to load rawdata index after preparing chunks: %v", err))
		return
	}
	changed := false
	for _, chunk := range created {
		for _, id := range createdIDs[chunk.ID] {
			summary, ok := rawStore.summaries[id]
			if !ok || summary.UploadChunk != chunk.ID || summary.UploadedAt != nil {
				continue
			}
			if err := os.Remove(filepath.Join(RawDirectory(), id+".json")); err != nil && !errors.Is(err, os.ErrNotExist) {
				common.SysError(common.LogText("failed to delete prepared rawdata record %s: %v", id, err))
				continue
			}
			delete(rawStore.summaries, id)
			changed = true
		}
	}
	if changed {
		if err := saveRawIndexLocked(); err != nil {
			common.SysError(common.LogText("failed to save rawdata index after deleting prepared records: %v", err))
		}
	}
}

func StartRawUploadPrepare() (RawUploadPrepareStatus, error) {
	rawUploadPrepareState.Lock()
	status := loadRawUploadPrepareStateLocked()
	if status.Running {
		rawUploadPrepareState.Unlock()
		return status, nil
	}
	now := time.Now().UTC()
	status = RawUploadPrepareStatus{Running: true, StartedAt: &now}
	rawUploadPrepareState.status = status
	if err := saveRawUploadPrepareStateLocked(); err != nil {
		rawUploadPrepareState.Unlock()
		return RawUploadPrepareStatus{}, err
	}
	rawUploadPrepareState.Unlock()

	go func() {
		rawUploadPrepareMu.Lock()
		defer rawUploadPrepareMu.Unlock()
		ctx, cancel := context.WithTimeout(context.Background(), rawUploadTimeout)
		defer cancel()
		lastSave := time.Now()
		report := func(processedRecords int, processedBytes int64, totalRecords int, totalBytes int64, created int) {
			now := time.Now()
			if processedRecords != totalRecords && processedRecords != 0 && now.Sub(lastSave) < 500*time.Millisecond {
				return
			}
			lastSave = now
			rawUploadPrepareState.Lock()
			current := loadRawUploadPrepareStateLocked()
			current.TotalRecords = totalRecords
			current.ProcessedRecords = processedRecords
			current.TotalBytes = totalBytes
			current.ProcessedBytes = processedBytes
			current.Created = created
			rawUploadPrepareState.status = current
			_ = saveRawUploadPrepareStateLocked()
			rawUploadPrepareState.Unlock()
		}
		result, err := prepareRawUpload(ctx, false, report)
		finished := time.Now().UTC()
		rawUploadPrepareState.Lock()
		current := loadRawUploadPrepareStateLocked()
		current.Running = false
		current.FinishedAt = &finished
		current.Created = result.Created
		current.MissingRecords = result.MissingRecords
		if err == nil {
			current.ProcessedRecords = current.TotalRecords
			current.ProcessedBytes = current.TotalBytes
		} else {
			current.Error = err.Error()
			common.SysError(common.LogText("failed to prepare rawdata upload chunks: %v", err))
		}
		rawUploadPrepareState.status = current
		_ = saveRawUploadPrepareStateLocked()
		rawUploadPrepareState.Unlock()
	}()
	return cloneRawUploadPrepareStatus(status), nil
}

func DeleteGeneratedRawUpload() (RawUploadDeleteGeneratedResult, error) {
	if rawUploadPrepareIsRunning() {
		return RawUploadDeleteGeneratedResult{}, errors.New("rawdata prepare is running")
	}
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return RawUploadDeleteGeneratedResult{}, err
	}
	readyIDs := make([]string, 0, len(rawUploadStore.chunks))
	for id, chunk := range rawUploadStore.chunks {
		if chunk.Status == RawUploadStatusUploading {
			return RawUploadDeleteGeneratedResult{}, errors.New("rawdata upload is running")
		}
		if chunk.Status == RawUploadStatusReady {
			readyIDs = append(readyIDs, id)
		}
	}
	return deleteRawUploadChunksLocked(readyIDs)
}

// DeleteGeneratedRawUploadChunk deletes one generated JSONL file. Removing a
// ready chunk returns its records to the unexported pool; removing an uploaded
// chunk also removes the local raw logs marked as uploaded by that chunk.
func DeleteGeneratedRawUploadChunk(id string) (RawUploadDeleteGeneratedResult, error) {
	if rawUploadPrepareIsRunning() {
		return RawUploadDeleteGeneratedResult{}, errors.New("rawdata prepare is running")
	}
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return RawUploadDeleteGeneratedResult{}, err
	}
	chunk, ok := rawUploadStore.chunks[id]
	if !ok || chunk.Status == RawUploadStatusDeleted {
		return RawUploadDeleteGeneratedResult{}, os.ErrNotExist
	}
	if chunk.Status == RawUploadStatusUploading {
		return RawUploadDeleteGeneratedResult{}, errors.New("rawdata upload is running")
	}
	return deleteRawUploadChunksLocked([]string{id})
}

func deleteRawUploadChunksLocked(ids []string) (RawUploadDeleteGeneratedResult, error) {
	result := RawUploadDeleteGeneratedResult{}
	removedReady := make(map[string]RawUploadChunk)
	removedUploaded := make(map[string]RawUploadChunk)
	for _, id := range ids {
		chunk, ok := rawUploadStore.chunks[id]
		if !ok {
			continue
		}
		switch chunk.Status {
		case RawUploadStatusReady:
			if err := os.Remove(rawUploadChunkPath(chunk)); err != nil && !errors.Is(err, os.ErrNotExist) {
				result.Failed++
				continue
			}
			delete(rawUploadStore.chunks, id)
			removedReady[id] = chunk
		case RawUploadStatusUploaded:
			if err := os.Remove(rawUploadChunkPath(chunk)); err != nil && !errors.Is(err, os.ErrNotExist) {
				result.Failed++
				continue
			}
			chunk.Status = RawUploadStatusDeleted
			rawUploadStore.chunks[id] = chunk
			removedUploaded[id] = chunk
		default:
			continue
		}
		result.DeletedChunks++
		result.Size += chunk.Size
	}
	if len(removedReady) == 0 && len(removedUploaded) == 0 {
		return result, nil
	}
	if err := saveRawUploadIndexLocked(); err != nil {
		for id, chunk := range removedReady {
			rawUploadStore.chunks[id] = chunk
		}
		for id, chunk := range removedUploaded {
			chunk.Status = RawUploadStatusUploaded
			rawUploadStore.chunks[id] = chunk
		}
		return RawUploadDeleteGeneratedResult{}, err
	}
	rawStore.Lock()
	defer rawStore.Unlock()
	if err := loadRawIndexLocked(); err != nil {
		return result, err
	}
	changed := false
	for id, summary := range rawStore.summaries {
		if _, ok := removedReady[summary.UploadChunk]; ok {
			summary.UploadChunk = ""
			rawStore.summaries[id] = summary
			result.Records++
			changed = true
			continue
		}
		if _, ok := removedUploaded[summary.UploadChunk]; ok && summary.UploadedAt != nil {
			if err := os.Remove(filepath.Join(RawDirectory(), id+".json")); err != nil && !errors.Is(err, os.ErrNotExist) {
				result.Failed++
				continue
			}
			delete(rawStore.summaries, id)
			result.Records++
			changed = true
		}
	}
	if changed {
		if err := saveRawIndexLocked(); err != nil {
			return result, err
		}
	}
	return result, nil
}

func restoreRawUploadSummaries(previous map[string]RawSummary) {
	if len(previous) == 0 {
		return
	}
	rawStore.Lock()
	defer rawStore.Unlock()
	// Reload the latest disk index and merge pending captures before rolling
	// back, so the full-map save cannot drop other slot processes' writes or
	// pending summaries enqueued after the failed transaction.
	if err := loadRawIndexLocked(); err != nil {
		common.SysError(common.LogText("failed to reload raw index while restoring upload summaries: %v", err))
		return
	}
	for id, summary := range previous {
		rawStore.summaries[id] = summary
	}
	_ = saveRawIndexLocked()
}

func rawUploadChunkByIDLocked(id string) (RawUploadChunk, bool) {
	if !validRawUploadChunkID(id) {
		return RawUploadChunk{}, false
	}
	chunk, ok := rawUploadStore.chunks[id]
	if !ok {
		return RawUploadChunk{}, false
	}
	return cloneRawUploadChunk(chunk), true
}

type RawUploadDownloadToken struct {
	Token     string    `json:"token"`
	URL       string    `json:"url"`
	ExpiresAt time.Time `json:"expires_at"`
}

type rawUploadDownloadTokenEntry struct {
	chunkID   string
	expiresAt time.Time
}

var rawUploadDownloadTokens = struct {
	sync.Mutex
	tokens map[string]rawUploadDownloadTokenEntry
}{tokens: make(map[string]rawUploadDownloadTokenEntry)}

func CreateRawUploadDownloadToken(id string) (RawUploadDownloadToken, error) {
	id = strings.TrimSpace(id)
	if _, _, err := RawUploadChunkDownloadPath(id); err != nil {
		return RawUploadDownloadToken{}, err
	}
	random := make([]byte, 32)
	if _, err := rand.Read(random); err != nil {
		return RawUploadDownloadToken{}, err
	}
	token := base64.RawURLEncoding.EncodeToString(random)
	now := time.Now().UTC()
	expiresAt := now.Add(rawUploadDownloadTokenTTL)
	rawUploadDownloadTokens.Lock()
	for key, entry := range rawUploadDownloadTokens.tokens {
		if !entry.expiresAt.After(now) {
			delete(rawUploadDownloadTokens.tokens, key)
		}
	}
	rawUploadDownloadTokens.tokens[token] = rawUploadDownloadTokenEntry{chunkID: id, expiresAt: expiresAt}
	rawUploadDownloadTokens.Unlock()
	return RawUploadDownloadToken{Token: token, ExpiresAt: expiresAt}, nil
}

func ResolveRawUploadDownloadToken(token string) (path string, fileName string, err error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return "", "", os.ErrNotExist
	}
	rawUploadDownloadTokens.Lock()
	entry, ok := rawUploadDownloadTokens.tokens[token]
	if ok && !entry.expiresAt.After(time.Now().UTC()) {
		delete(rawUploadDownloadTokens.tokens, token)
		ok = false
	}
	rawUploadDownloadTokens.Unlock()
	if !ok {
		return "", "", os.ErrNotExist
	}
	return RawUploadChunkDownloadPath(entry.chunkID)
}

func RawUploadChunkDownloadPath(id string) (path string, fileName string, err error) {
	id = strings.TrimSpace(id)
	if !validRawUploadChunkID(id) {
		return "", "", os.ErrNotExist
	}
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return "", "", err
	}
	chunk, ok := rawUploadChunkByIDLocked(id)
	if !ok || chunk.Status == RawUploadStatusDeleted {
		return "", "", os.ErrNotExist
	}
	path = rawUploadChunkPath(chunk)
	info, err := os.Stat(path)
	if err != nil {
		return "", "", err
	}
	if !info.Mode().IsRegular() {
		return "", "", os.ErrNotExist
	}
	return path, chunk.FileName, nil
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
	now := time.Now().UTC()
	chunk.Status = RawUploadStatusUploading
	chunk.Error = ""
	chunk.UploadedBytes = 0
	chunk.UploadingAt = &now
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
	chunk.UploadedBytes = 0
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
	current.UploadedBytes = current.Size
	current.UploadingAt = nil
	current.UploadedAt = &uploadedAt
	current.S3Key = rawUploadChunkObjectKey(settings, current)
	current.S3URI = rawUploadS3URI(settings.Bucket, current.S3Key)
	rawUploadStore.chunks[chunk.ID] = current
	if err := saveRawUploadIndexLocked(); err != nil {
		rawUploadStore.chunks[chunk.ID] = previous
		return RawUploadChunk{}, err
	}
	invalidateRawS3InventoryCache()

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

func rawUploadHTTPClient(settings RawUploadSettings) (*http.Client, error) {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	if settings.Proxy == "" {
		return &http.Client{Transport: transport}, nil
	}
	parsed, err := url.Parse(settings.Proxy)
	if err != nil || parsed == nil || parsed.Host == "" {
		return nil, errors.New("invalid raw upload proxy URL")
	}
	switch strings.ToLower(parsed.Scheme) {
	case "http", "https":
		transport.Proxy = http.ProxyURL(parsed)
	case "socks5", "socks5h":
		proxyURL := *parsed
		// x/net/proxy's SOCKS5 dialer sends the hostname to the proxy, so
		// socks5h maps to the same behavior and avoids local DNS resolution.
		proxyURL.Scheme = "socks5"
		dialer, err := proxy.FromURL(&proxyURL, &net.Dialer{Timeout: 30 * time.Second, KeepAlive: 30 * time.Second})
		if err != nil {
			return nil, fmt.Errorf("invalid raw upload proxy: %w", err)
		}
		transport.Proxy = nil
		transport.DialContext = rawUploadProxyDialContext(dialer)
		transport.TLSHandshakeTimeout = 15 * time.Second
	default:
		return nil, fmt.Errorf("invalid raw upload proxy scheme: %s", parsed.Scheme)
	}
	return &http.Client{Transport: transport}, nil
}

func rawUploadProxyDialContext(dialer proxy.Dialer) func(ctx context.Context, network, address string) (net.Conn, error) {
	if contextDialer, ok := dialer.(proxy.ContextDialer); ok {
		return contextDialer.DialContext
	}
	return func(ctx context.Context, network, address string) (net.Conn, error) {
		type dialResult struct {
			conn net.Conn
			err  error
		}
		resultCh := make(chan dialResult, 1)
		go func() {
			conn, err := dialer.Dial(network, address)
			resultCh <- dialResult{conn: conn, err: err}
		}()
		select {
		case <-ctx.Done():
			go func() {
				result := <-resultCh
				if result.conn != nil {
					_ = result.conn.Close()
				}
			}()
			return nil, ctx.Err()
		case result := <-resultCh:
			return result.conn, result.err
		}
	}
}

func rawUploadS3Client(settings RawUploadSettings) (*s3.Client, error) {
	httpClient, err := rawUploadHTTPClient(settings)
	if err != nil {
		return nil, err
	}
	cfg := aws.Config{
		Region:      settings.Region,
		Credentials: credentials.NewStaticCredentialsProvider(settings.AccessKey, settings.SecretKey, ""),
		HTTPClient:  httpClient,
	}
	endpoint, _ := url.Parse(settings.Endpoint)
	usePathStyle := endpoint != nil && !strings.HasSuffix(strings.ToLower(endpoint.Hostname()), "amazonaws.com")
	return s3.NewFromConfig(cfg, func(options *s3.Options) {
		if settings.Endpoint != "" {
			options.BaseEndpoint = aws.String(settings.Endpoint)
		}
		options.UsePathStyle = usePathStyle
	}), nil
}

func rawUploadUpdateProgress(id string, uploadedBytes int64) {
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return
	}
	chunk, ok := rawUploadStore.chunks[id]
	if !ok || chunk.Status != RawUploadStatusUploading {
		return
	}
	if uploadedBytes < 0 {
		uploadedBytes = 0
	}
	if chunk.Size > 0 && uploadedBytes > chunk.Size {
		uploadedBytes = chunk.Size
	}
	if chunk.UploadedBytes == uploadedBytes {
		return
	}
	chunk.UploadedBytes = uploadedBytes
	rawUploadStore.chunks[id] = chunk
	_ = saveRawUploadIndexLocked()
	updateRawArchiveS3Progress(id, uploadedBytes, chunk.Size)
}

type rawUploadProgressReader struct {
	*os.File
	total      int64
	read       atomic.Int64
	sequential atomic.Int64
	reportMu   sync.Mutex
	lastReport time.Time
	onProgress func(int64)
}

func (reader *rawUploadProgressReader) advance(readBytes int64) {
	if readBytes <= 0 || reader.onProgress == nil {
		return
	}
	if reader.total > 0 {
		readBytes = min(readBytes, reader.total)
	}
	for current := reader.read.Load(); readBytes > current; current = reader.read.Load() {
		if reader.read.CompareAndSwap(current, readBytes) {
			break
		}
	}
	progress := reader.read.Load()
	reader.reportMu.Lock()
	now := time.Now()
	if progress < reader.total && !reader.lastReport.IsZero() && now.Sub(reader.lastReport) < time.Second {
		reader.reportMu.Unlock()
		return
	}
	reader.lastReport = now
	reader.reportMu.Unlock()
	reader.onProgress(progress)
}

func (reader *rawUploadProgressReader) Read(p []byte) (int, error) {
	n, err := reader.File.Read(p)
	if n > 0 {
		reader.advance(reader.sequential.Add(int64(n)))
	}
	return n, err
}

// The S3 upload manager serves multipart parts through io.SectionReader when
// the body implements io.ReaderAt, so part data is read with ReadAt and never
// passes through Read. Track both paths to keep uploaded_bytes up to date.
func (reader *rawUploadProgressReader) ReadAt(p []byte, offset int64) (int, error) {
	n, err := reader.File.ReadAt(p, offset)
	if n > 0 {
		reader.advance(offset + int64(n))
	}
	return n, err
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
	progressReader := &rawUploadProgressReader{
		File: file, total: chunk.Size, lastReport: time.Now(),
		onProgress: func(uploaded int64) { rawUploadUpdateProgress(id, uploaded) },
	}
	client, err := rawUploadS3Client(settings)
	if err != nil {
		rawUploadMarkFailed(id, err)
		return RawUploadChunk{}, err
	}
	uploader := manager.NewUploader(client, func(u *manager.Uploader) {
		u.PartSize = 64 << 20
		u.Concurrency = 2
		u.LeavePartsOnError = false
	})
	_, err = uploader.Upload(ctx, &s3.PutObjectInput{
		Bucket: aws.String(settings.Bucket),
		Key:    aws.String(chunk.S3Key),
		Body:   progressReader,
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
			run := func() {
				ctx, cancel := context.WithTimeout(context.Background(), rawArchiveTransferTimeout)
				defer cancel()
				if err := RunRawUploadAutomationOnce(ctx); err != nil {
					common.SysError(common.LogText("rawdata automation failed: %v", err))
				}
			}
			run()
			ticker := time.NewTicker(10 * time.Minute)
			defer ticker.Stop()
			for range ticker.C {
				run()
			}
		}()
	})
}
