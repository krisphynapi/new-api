package conversationtrace

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
)

const (
	rawArchiveStateName    = "archive-state.json"
	rawArchiveHistoryName  = "archive-history.json"
	rawArchiveSettingsName = "archive-settings.json"

	rawArchiveStagePreparing    = "preparing"
	rawArchiveStageS3Upload     = "s3_upload"
	rawArchiveStageTransferring = "transferring"
	rawArchiveStageVerifying    = "verifying"
	rawArchiveStageCleanup      = "cleanup"
	rawArchiveStageIdle         = "idle"

	rawArchiveStatusVerified = "archived_and_deleted"
)

const (
	rawArchiveConfigFileEnv      = "CONVERSATION_RAW_ARCHIVE_CONFIG"
	rawArchiveHostEnv            = "CONVERSATION_RAW_ARCHIVE_HOST"
	rawArchiveUserEnv            = "CONVERSATION_RAW_ARCHIVE_USER"
	rawArchivePortEnv            = "CONVERSATION_RAW_ARCHIVE_PORT"
	rawArchiveKeyEnv             = "CONVERSATION_RAW_ARCHIVE_KEY"
	rawArchiveKnownHostsEnv      = "CONVERSATION_RAW_ARCHIVE_KNOWN_HOSTS"
	rawArchiveDirEnv             = "CONVERSATION_RAW_ARCHIVE_DIR"
	rawArchiveAutoDeleteEnv      = "CONVERSATION_RAW_ARCHIVE_AUTO_DELETE"
	rawArchiveDefaultConfigFile  = "/data/rawdata-archive/config.json"
	rawArchiveSSHTimeout         = 30 * time.Second
	rawArchiveVerifyTimeout      = 10 * time.Minute
	rawArchiveTransferTimeout    = 12 * time.Hour
	rawArchiveHistoryLimit       = 50
	rawArchiveCommandOutputLimit = 64 << 10
	// rawArchiveAnalyticsOutputLimit lets the analytics endpoint list a large
	// archive directory without the 64KiB browse truncation; the browse path
	// keeps the smaller limit unchanged.
	rawArchiveAnalyticsOutputLimit = 16 << 20
)

var (
	rawArchiveAutoMutex = newRawDataMutex("raw-auto.lock")

	rawArchiveState = struct {
		sync.Mutex
		loaded bool
		status RawUploadArchiveStatus
	}{}

	rawArchiveHistoryMu sync.Mutex
	rawArchiveHistory   []RawUploadArchiveRecord

	rawArchiveRemoteSizeRe  = regexp.MustCompile(`^\s*(\d+)\s*$`)
	rawArchiveRemoteSHALine = regexp.MustCompile(`(?m)^([0-9a-f]{64})\s+`)
)

type RawUploadArchiveStatus struct {
	Configured         bool                     `json:"configured"`
	AutoDelete         bool                     `json:"auto_delete"`
	Running            bool                     `json:"running"`
	Stage              string                   `json:"stage,omitempty"`
	ChunkID            string                   `json:"chunk_id,omitempty"`
	FileName           string                   `json:"file_name,omitempty"`
	ArchiveSize        int64                    `json:"archive_size,omitempty"`
	ArchiveSHA256      string                   `json:"archive_sha256,omitempty"`
	RemotePath         string                   `json:"remote_path,omitempty"`
	Error              string                   `json:"error,omitempty"`
	StageStartedAt     *time.Time               `json:"stage_started_at,omitempty"`
	ProgressBytes      int64                    `json:"progress_bytes,omitempty"`
	ProgressTotalBytes int64                    `json:"progress_total_bytes,omitempty"`
	ProgressPercent    float64                  `json:"progress_percent,omitempty"`
	UpdatedAt          *time.Time               `json:"updated_at,omitempty"`
	History            []RawUploadArchiveRecord `json:"history,omitempty"`
}

type RawUploadArchiveRecord struct {
	Time          time.Time `json:"time"`
	ChunkID       string    `json:"chunk_id"`
	FileName      string    `json:"file_name"`
	Size          int64     `json:"size"`
	Records       int       `json:"records"`
	S3URI         string    `json:"s3_uri"`
	ArchiveSize   int64     `json:"archive_size"`
	ArchiveSHA256 string    `json:"archive_sha256"`
	RemotePath    string    `json:"remote_path"`
	Status        string    `json:"status"`
	Error         string    `json:"error,omitempty"`
}

type rawArchiveConfig struct {
	Host           string
	User           string
	Port           string
	KeyPath        string
	KnownHostsPath string
	RemoteDir      string
	AutoDelete     bool
}

type rawArchiveSettingsFile struct {
	AutoDelete *bool `json:"auto_delete,omitempty"`
}

type rawArchiveConfigFile struct {
	Host           string `json:"host"`
	User           string `json:"user"`
	Port           string `json:"port"`
	KeyPath        string `json:"key"`
	KnownHostsPath string `json:"known_hosts"`
	RemoteDir      string `json:"remote_dir"`
	AutoDelete     *bool  `json:"auto_delete,omitempty"`
}

func (cfg rawArchiveConfig) archiveTarget(archiveName string) string {
	return path.Join(cfg.RemoteDir, archiveName)
}

func envOrDefault(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}

func loadRawArchiveConfig() rawArchiveConfig {
	cfg := rawArchiveConfig{
		User:       "root",
		Port:       "22",
		RemoteDir:  "/data/trajectory-archive",
		AutoDelete: true,
	}
	configPath := envOrDefault(rawArchiveConfigFileEnv, rawArchiveDefaultConfigFile)
	if data, err := os.ReadFile(configPath); err == nil {
		var file rawArchiveConfigFile
		if common.Unmarshal(data, &file) == nil {
			apply := func(dst *string, value string) {
				if value = strings.TrimSpace(value); value != "" {
					*dst = value
				}
			}
			apply(&cfg.Host, file.Host)
			apply(&cfg.User, file.User)
			apply(&cfg.Port, file.Port)
			apply(&cfg.KeyPath, file.KeyPath)
			apply(&cfg.KnownHostsPath, file.KnownHostsPath)
			apply(&cfg.RemoteDir, file.RemoteDir)
			if file.AutoDelete != nil {
				cfg.AutoDelete = *file.AutoDelete
			}
		}
	}
	cfg.Host = envOrDefault(rawArchiveHostEnv, cfg.Host)
	cfg.User = envOrDefault(rawArchiveUserEnv, cfg.User)
	cfg.Port = envOrDefault(rawArchivePortEnv, cfg.Port)
	cfg.KeyPath = envOrDefault(rawArchiveKeyEnv, cfg.KeyPath)
	cfg.KnownHostsPath = envOrDefault(rawArchiveKnownHostsEnv, cfg.KnownHostsPath)
	cfg.RemoteDir = envOrDefault(rawArchiveDirEnv, cfg.RemoteDir)
	if raw := strings.TrimSpace(os.Getenv(rawArchiveAutoDeleteEnv)); raw != "" {
		if parsed, err := strconv.ParseBool(raw); err == nil {
			cfg.AutoDelete = parsed
		}
	}
	if data, err := os.ReadFile(rawArchiveSettingsPath()); err == nil {
		var settings rawArchiveSettingsFile
		if common.Unmarshal(data, &settings) == nil && settings.AutoDelete != nil {
			cfg.AutoDelete = *settings.AutoDelete
		}
	}
	return cfg
}

func (cfg rawArchiveConfig) Validate() error {
	if cfg.Host == "" {
		return errors.New("rawdata archive host is not configured")
	}
	if strings.ContainsAny(cfg.Host, " \t\r\n/") {
		return errors.New("rawdata archive host is invalid")
	}
	if strings.TrimSpace(cfg.User) == "" || strings.ContainsAny(cfg.User, " \t\r\n@/") {
		return errors.New("rawdata archive user is invalid")
	}
	port, err := strconv.Atoi(cfg.Port)
	if err != nil || port < 1 || port > 65535 {
		return errors.New("rawdata archive port is invalid")
	}
	if cfg.KeyPath == "" {
		return errors.New("rawdata archive SSH key is not configured")
	}
	info, err := os.Stat(cfg.KeyPath)
	if err != nil || !info.Mode().IsRegular() {
		return errors.New("rawdata archive SSH key is not readable")
	}
	if cfg.KnownHostsPath == "" {
		return errors.New("rawdata archive known_hosts is not configured")
	}
	if !path.IsAbs(cfg.RemoteDir) {
		return errors.New("rawdata archive remote path must be absolute")
	}
	return nil
}

func (cfg rawArchiveConfig) Configured() bool {
	return cfg.Validate() == nil
}

func cloneRawUploadArchiveStatus(status RawUploadArchiveStatus) RawUploadArchiveStatus {
	if status.StageStartedAt != nil {
		started := *status.StageStartedAt
		status.StageStartedAt = &started
	}
	if status.UpdatedAt != nil {
		updated := *status.UpdatedAt
		status.UpdatedAt = &updated
	}
	if status.History != nil {
		status.History = append([]RawUploadArchiveRecord(nil), status.History...)
	}
	return status
}

func rawArchiveStatePath() string {
	return filepath.Join(rawUploadDir(), rawArchiveStateName)
}

func rawArchiveHistoryPath() string {
	return filepath.Join(rawUploadDir(), rawArchiveHistoryName)
}

func rawArchiveSettingsPath() string {
	return filepath.Join(rawUploadDir(), rawArchiveSettingsName)
}

func loadRawArchiveStateLocked() RawUploadArchiveStatus {
	status := rawArchiveState.status
	if data, err := os.ReadFile(rawArchiveStatePath()); err == nil {
		var diskStatus RawUploadArchiveStatus
		if err := common.Unmarshal(data, &diskStatus); err == nil {
			status = diskStatus
			rawArchiveState.status = status
		}
	}
	rawArchiveState.loaded = true
	if status.Running && (status.UpdatedAt == nil || time.Since(*status.UpdatedAt) > rawUploadTimeout) {
		status.Running = false
		status.Error = "rawdata archive interrupted"
		now := time.Now().UTC()
		status.UpdatedAt = &now
		rawArchiveState.status = status
		_ = saveRawArchiveStateLocked()
	}
	return cloneRawUploadArchiveStatus(status)
}

func saveRawArchiveStateLocked() error {
	if err := ensureRawUploadDir(); err != nil {
		return err
	}
	data, err := common.Marshal(rawArchiveState.status)
	if err != nil {
		return err
	}
	return writeAtomic(rawArchiveStatePath(), data, 0o600)
}

func updateRawArchiveState(fn func(status *RawUploadArchiveStatus)) {
	rawArchiveState.Lock()
	defer rawArchiveState.Unlock()
	status := loadRawArchiveStateLocked()
	previousStage := status.Stage
	previousChunkID := status.ChunkID
	fn(&status)
	now := time.Now().UTC()
	if status.Stage != previousStage || status.ChunkID != previousChunkID {
		status.StageStartedAt = &now
		status.ProgressBytes = 0
		status.ProgressTotalBytes = 0
		status.ProgressPercent = 0
		if (status.Stage == rawArchiveStageVerifying || status.Stage == rawArchiveStageCleanup) && status.ArchiveSize > 0 {
			status.ProgressBytes = status.ArchiveSize
			status.ProgressTotalBytes = status.ArchiveSize
			status.ProgressPercent = 100
		}
	}
	status.UpdatedAt = &now
	rawArchiveState.status = status
	_ = saveRawArchiveStateLocked()
}

func updateRawArchiveProgress(processedBytes, totalBytes int64) {
	if totalBytes <= 0 {
		return
	}
	if processedBytes < 0 {
		processedBytes = 0
	}
	if processedBytes > totalBytes {
		processedBytes = totalBytes
	}
	rawArchiveState.Lock()
	defer rawArchiveState.Unlock()
	status := loadRawArchiveStateLocked()
	if !status.Running {
		return
	}
	status.ProgressBytes = processedBytes
	status.ProgressTotalBytes = totalBytes
	status.ProgressPercent = float64(processedBytes) * 100 / float64(totalBytes)
	now := time.Now().UTC()
	status.UpdatedAt = &now
	rawArchiveState.status = status
	_ = saveRawArchiveStateLocked()
}

func updateRawArchiveS3Progress(chunkID string, uploadedBytes, totalBytes int64) {
	if totalBytes <= 0 {
		return
	}
	if uploadedBytes < 0 {
		uploadedBytes = 0
	}
	if uploadedBytes > totalBytes {
		uploadedBytes = totalBytes
	}
	rawArchiveState.Lock()
	defer rawArchiveState.Unlock()
	status := loadRawArchiveStateLocked()
	if !status.Running || status.Stage != rawArchiveStageS3Upload || status.ChunkID != chunkID {
		return
	}
	status.ProgressBytes = uploadedBytes
	status.ProgressTotalBytes = totalBytes
	status.ProgressPercent = float64(uploadedBytes) * 100 / float64(totalBytes)
	now := time.Now().UTC()
	status.UpdatedAt = &now
	rawArchiveState.status = status
	_ = saveRawArchiveStateLocked()
}

func rawArchiveProcessRChar(pid int) int64 {
	data, err := os.ReadFile(fmt.Sprintf("/proc/%d/io", pid))
	if err != nil {
		return 0
	}
	for line := range strings.SplitSeq(string(data), "\n") {
		value, ok := strings.CutPrefix(line, "rchar:")
		if !ok {
			continue
		}
		parsed, err := strconv.ParseInt(strings.TrimSpace(value), 10, 64)
		if err == nil && parsed > 0 {
			return parsed
		}
	}
	return 0
}

func loadRawArchiveHistory() []RawUploadArchiveRecord {
	rawArchiveHistoryMu.Lock()
	defer rawArchiveHistoryMu.Unlock()
	if rawArchiveHistory != nil {
		return append([]RawUploadArchiveRecord(nil), rawArchiveHistory...)
	}
	var records []RawUploadArchiveRecord
	if data, err := os.ReadFile(rawArchiveHistoryPath()); err == nil {
		_ = common.Unmarshal(data, &records)
	}
	rawArchiveHistory = records
	return append([]RawUploadArchiveRecord(nil), records...)
}

func appendRawArchiveHistory(record RawUploadArchiveRecord) {
	rawArchiveHistoryMu.Lock()
	defer rawArchiveHistoryMu.Unlock()
	records := rawArchiveHistory
	if records == nil {
		records = []RawUploadArchiveRecord{}
		if data, err := os.ReadFile(rawArchiveHistoryPath()); err == nil {
			_ = common.Unmarshal(data, &records)
		}
	}
	records = append(records, record)
	if len(records) > rawArchiveHistoryLimit {
		records = records[len(records)-rawArchiveHistoryLimit:]
	}
	rawArchiveHistory = records
	if err := ensureRawUploadDir(); err != nil {
		return
	}
	if data, err := common.Marshal(records); err == nil {
		_ = writeAtomic(rawArchiveHistoryPath(), data, 0o600)
	}
}

func getRawUploadArchiveStatus(cfg rawArchiveConfig) RawUploadArchiveStatus {
	rawArchiveState.Lock()
	defer rawArchiveState.Unlock()
	status := loadRawArchiveStateLocked()
	status.Configured = cfg.Configured()
	status.AutoDelete = cfg.AutoDelete
	status.History = loadRawArchiveHistory()
	return status
}

func SaveRawUploadArchiveSettings(autoDelete bool) (RawUploadArchiveStatus, error) {
	if err := ensureRawUploadDir(); err != nil {
		return RawUploadArchiveStatus{}, err
	}
	payload, err := common.Marshal(rawArchiveSettingsFile{AutoDelete: &autoDelete})
	if err != nil {
		return RawUploadArchiveStatus{}, err
	}
	if err := writeAtomic(rawArchiveSettingsPath(), payload, 0o600); err != nil {
		return RawUploadArchiveStatus{}, err
	}
	return getRawUploadArchiveStatus(loadRawArchiveConfig()), nil
}

func rawArchiveShellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", `'\''`) + "'"
}

func (cfg rawArchiveConfig) sshBaseArgs() []string {
	args := []string{
		"-i", cfg.KeyPath,
		"-p", cfg.Port,
		"-o", "BatchMode=yes",
		"-o", "StrictHostKeyChecking=accept-new",
		"-o", "UserKnownHostsFile=" + cfg.KnownHostsPath,
		"-o", "ConnectTimeout=20",
	}
	return args
}

func (cfg rawArchiveConfig) sshTarget() string {
	return cfg.User + "@" + cfg.Host
}

type limitedBuffer struct {
	limit int
	buf   bytes.Buffer
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if b.limit <= 0 {
		return len(p), nil
	}
	if b.buf.Len() < b.limit {
		remaining := b.limit - b.buf.Len()
		if len(p) > remaining {
			_, _ = b.buf.Write(p[:remaining])
		} else {
			_, _ = b.buf.Write(p)
		}
	}
	return len(p), nil
}

func (b *limitedBuffer) String() string {
	return strings.TrimSpace(b.buf.String())
}

func runRawArchiveCommand(ctx context.Context, timeout time.Duration, name string, args ...string) (string, error) {
	return runRawArchiveCommandWithProgress(ctx, timeout, name, args, nil)
}

func runRawArchiveCommandWithProgress(ctx context.Context, timeout time.Duration, name string, args []string, onProgress func(pid int)) (string, error) {
	return runRawArchiveCommandWithProgressLimited(ctx, timeout, rawArchiveCommandOutputLimit, name, args, onProgress)
}

// runRawArchiveCommandLimited runs a remote command with a custom stdout/stderr
// capture ceiling; larger ceilings are used by analytics to avoid truncating
// a long directory listing.
func runRawArchiveCommandLimited(ctx context.Context, timeout time.Duration, outputLimit int, name string, args ...string) (string, error) {
	return runRawArchiveCommandWithProgressLimited(ctx, timeout, outputLimit, name, args, nil)
}

func runRawArchiveCommandWithProgressLimited(ctx context.Context, timeout time.Duration, outputLimit int, name string, args []string, onProgress func(pid int)) (string, error) {
	runCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(runCtx, name, args...)
	stdout := &limitedBuffer{limit: outputLimit}
	stderr := &limitedBuffer{limit: outputLimit}
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	if err := cmd.Start(); err != nil {
		return "", fmt.Errorf("%s failed: %w", name, err)
	}
	done := make(chan struct{})
	if onProgress != nil && cmd.Process != nil {
		pid := cmd.Process.Pid
		go func() {
			ticker := time.NewTicker(2 * time.Second)
			defer ticker.Stop()
			for {
				select {
				case <-done:
					return
				case <-ticker.C:
					onProgress(pid)
				}
			}
		}()
	}
	err := cmd.Wait()
	if onProgress != nil {
		close(done)
	}
	output := strings.TrimSpace(strings.TrimSpace(stdout.String()) + "\n" + strings.TrimSpace(stderr.String()))
	if err != nil {
		return output, fmt.Errorf("%s failed: %w: %s", name, err, tailString(output, 600))
	}
	return output, nil
}

func tailString(value string, maxLength int) string {
	if len(value) <= maxLength {
		return value
	}
	return value[len(value)-maxLength:]
}

func runRawArchiveSSH(ctx context.Context, cfg rawArchiveConfig, timeout time.Duration, remoteCommand string) (string, error) {
	args := append(cfg.sshBaseArgs(), cfg.sshTarget(), remoteCommand)
	return runRawArchiveCommand(ctx, timeout, "ssh", args...)
}

func runRawArchiveRsync(ctx context.Context, cfg rawArchiveConfig, localPath, remoteDir string, totalBytes int64) error {
	sshParts := append([]string{"ssh"}, cfg.sshBaseArgs()...)
	for i, part := range sshParts {
		sshParts[i] = rawArchiveShellQuote(part)
	}
	args := []string{
		"-a",
		"--partial",
		"--append-verify",
		"--protect-args",
		"-e", strings.Join(sshParts, " "),
		localPath,
		cfg.sshTarget() + ":" + strings.TrimSuffix(remoteDir, "/") + "/",
	}
	_, err := runRawArchiveCommandWithProgress(ctx, rawArchiveTransferTimeout, "rsync", args, func(pid int) {
		if processed := rawArchiveProcessRChar(pid); processed > 0 {
			updateRawArchiveProgress(processed, totalBytes)
		}
	})
	return err
}

func rawArchiveSHA256File(path string) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	hash := sha256.New()
	if _, err := io.CopyBuffer(hash, file, make([]byte, 8<<20)); err != nil {
		return "", err
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

func verifyRawArchiveRemoteFile(ctx context.Context, cfg rawArchiveConfig, remotePath string, archiveSize int64, archiveSHA string) error {
	sizeOutput, err := runRawArchiveSSH(ctx, cfg, rawArchiveVerifyTimeout, "stat -c %s -- "+rawArchiveShellQuote(remotePath))
	if err != nil {
		return err
	}
	match := rawArchiveRemoteSizeRe.FindStringSubmatch(sizeOutput)
	if match == nil {
		return fmt.Errorf("unexpected remote archive size output: %s", tailString(sizeOutput, 200))
	}
	remoteSize, err := strconv.ParseInt(match[1], 10, 64)
	if err != nil || remoteSize != archiveSize {
		return fmt.Errorf("remote archive size mismatch: remote=%s local=%d", match[1], archiveSize)
	}
	shaOutput, err := runRawArchiveSSH(ctx, cfg, rawArchiveVerifyTimeout, "sha256sum -- "+rawArchiveShellQuote(remotePath))
	if err != nil {
		return err
	}
	shaMatch := rawArchiveRemoteSHALine.FindStringSubmatch(shaOutput)
	if shaMatch == nil || shaMatch[1] != archiveSHA {
		return fmt.Errorf("remote archive sha256 mismatch: remote=%s local=%s", tailString(shaOutput, 100), archiveSHA)
	}
	return nil
}

func updateRawUploadChunkArchive(id string, fn func(chunk *RawUploadChunk)) (RawUploadChunk, error) {
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return RawUploadChunk{}, err
	}
	chunk, ok := rawUploadStore.chunks[id]
	if !ok || chunk.Status == RawUploadStatusDeleted {
		return RawUploadChunk{}, os.ErrNotExist
	}
	previous := chunk
	fn(&chunk)
	rawUploadStore.chunks[id] = chunk
	if err := saveRawUploadIndexLocked(); err != nil {
		rawUploadStore.chunks[id] = previous
		return RawUploadChunk{}, err
	}
	return cloneRawUploadChunk(chunk), nil
}

func archiveUploadedRawChunk(ctx context.Context, cfg rawArchiveConfig, chunk RawUploadChunk) error {
	sourcePath := rawUploadChunkPath(chunk)
	info, err := os.Stat(sourcePath)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("rawdata source is not a regular file: %s", chunk.FileName)
	}
	archiveSize := info.Size()
	archiveSHA, err := rawArchiveSHA256File(sourcePath)
	if err != nil {
		return err
	}
	archiveName := chunk.FileName
	remoteArchivePath := cfg.archiveTarget(archiveName)

	updateRawArchiveState(func(status *RawUploadArchiveStatus) {
		status.Running = true
		status.Stage = rawArchiveStageTransferring
		status.ChunkID = chunk.ID
		status.FileName = chunk.FileName
		status.Error = ""
		status.ArchiveSize = archiveSize
		status.ArchiveSHA256 = archiveSHA
		status.RemotePath = remoteArchivePath
	})

	if _, err := runRawArchiveSSH(ctx, cfg, rawArchiveSSHTimeout, "mkdir -p -- "+rawArchiveShellQuote(cfg.RemoteDir)); err != nil {
		return err
	}
	updateRawArchiveProgress(0, archiveSize)
	if err := runRawArchiveRsync(ctx, cfg, sourcePath, cfg.RemoteDir, archiveSize); err != nil {
		return err
	}
	updateRawArchiveProgress(archiveSize, archiveSize)
	updateRawArchiveState(func(status *RawUploadArchiveStatus) {
		status.Stage = rawArchiveStageVerifying
	})
	if err := verifyRawArchiveRemoteFile(ctx, cfg, remoteArchivePath, archiveSize, archiveSHA); err != nil {
		return err
	}
	chunk, err = updateRawUploadChunkArchive(chunk.ID, func(current *RawUploadChunk) {
		current.ArchiveStatus = "uploaded"
		current.ArchivePath = remoteArchivePath
		current.ArchiveSize = archiveSize
		current.ArchiveSHA256 = archiveSHA
		current.ArchiveError = ""
	})
	if err != nil {
		return err
	}
	historyStatus := "archived"
	if cfg.AutoDelete {
		updateRawArchiveState(func(status *RawUploadArchiveStatus) {
			status.Stage = rawArchiveStageCleanup
		})
		if _, err := DeleteGeneratedRawUploadChunk(chunk.ID); err != nil {
			return err
		}
		historyStatus = rawArchiveStatusVerified
	}
	appendRawArchiveHistory(RawUploadArchiveRecord{
		Time:          time.Now().UTC(),
		ChunkID:       chunk.ID,
		FileName:      chunk.FileName,
		Size:          chunk.Size,
		Records:       chunk.Records,
		S3URI:         chunk.S3URI,
		ArchiveSize:   archiveSize,
		ArchiveSHA256: archiveSHA,
		RemotePath:    remoteArchivePath,
		Status:        historyStatus,
	})
	updateRawArchiveState(func(status *RawUploadArchiveStatus) {
		status.Running = false
		status.Stage = rawArchiveStageIdle
		status.ChunkID = ""
		status.FileName = ""
		status.ArchiveSize = 0
		status.ArchiveSHA256 = ""
		status.RemotePath = ""
		status.Error = ""
	})
	return nil
}

func rawUploadSortChunks(chunks []RawUploadChunk, status string) []RawUploadChunk {
	filtered := make([]RawUploadChunk, 0)
	for _, chunk := range chunks {
		if chunk.Status == status {
			filtered = append(filtered, chunk)
		}
	}
	for i := range filtered {
		for j := i + 1; j < len(filtered); j++ {
			if filtered[j].CreatedAt.Before(filtered[i].CreatedAt) {
				filtered[i], filtered[j] = filtered[j], filtered[i]
			}
		}
	}
	return filtered
}

func waitForRawUploadPrepare(ctx context.Context) error {
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		status := loadRawUploadPrepareStatus()
		if !status.Running {
			if status.Error != "" {
				return errors.New(status.Error)
			}
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
}

func runRawUploadAutomationLocked(ctx context.Context) error {
	prepared := false
	for range 4 {
		if err := ctx.Err(); err != nil {
			return err
		}
		status, err := GetRawUploadStatus()
		if err != nil {
			return err
		}
		if status.Prepare.Running {
			return nil
		}
		if len(status.Chunks) == 0 && !prepared && status.Summary.UnexportedSize >= rawUploadChunkBytes {
			prepared = true
			updateRawArchiveState(func(archive *RawUploadArchiveStatus) {
				archive.Running = true
				archive.Stage = rawArchiveStagePreparing
				archive.Error = ""
			})
			if _, err := StartRawUploadPrepare(); err != nil {
				return err
			}
			if err := waitForRawUploadPrepare(ctx); err != nil {
				return err
			}
			afterPrepare, err := GetRawUploadStatus()
			if err != nil {
				return err
			}
			if len(afterPrepare.Chunks) == 0 {
				updateRawArchiveState(func(archive *RawUploadArchiveStatus) {
					archive.Running = false
					archive.Stage = rawArchiveStageIdle
					archive.Error = ""
				})
				return nil
			}
			continue
		}
		uploading := rawUploadSortChunks(status.Chunks, RawUploadStatusUploading)
		if len(uploading) > 0 {
			return nil
		}
		ready := rawUploadSortChunks(status.Chunks, RawUploadStatusReady)
		if len(ready) > 0 {
			uploadSettings := loadRawUploadSettings()
			if err := ValidateRawUploadSettings(uploadSettings); err != nil {
				return fmt.Errorf("raw upload settings are not configured: %w", err)
			}
			chunk := ready[0]
			updateRawArchiveState(func(archive *RawUploadArchiveStatus) {
				archive.Running = true
				archive.Stage = rawArchiveStageS3Upload
				archive.ChunkID = chunk.ID
				archive.FileName = chunk.FileName
				archive.Error = ""
			})
			updateRawArchiveProgress(0, chunk.Size)
			if _, err := UploadRawChunk(ctx, chunk.ID); err != nil {
				updateRawArchiveState(func(archive *RawUploadArchiveStatus) {
					archive.Running = false
					archive.Error = err.Error()
				})
				return err
			}
			continue
		}
		uploaded := rawUploadSortChunks(status.Chunks, RawUploadStatusUploaded)
		if len(uploaded) > 0 {
			pending := make([]RawUploadChunk, 0, len(uploaded))
			for _, chunk := range uploaded {
				if chunk.ArchiveStatus != "uploaded" {
					pending = append(pending, chunk)
				}
			}
			uploaded = pending
		}
		if len(uploaded) == 0 {
			updateRawArchiveState(func(archive *RawUploadArchiveStatus) {
				archive.Running = false
				archive.Stage = rawArchiveStageIdle
				archive.ChunkID = ""
				archive.FileName = ""
				archive.Error = ""
			})
			return nil
		}
		cfg := loadRawArchiveConfig()
		if err := cfg.Validate(); err != nil {
			updateRawArchiveState(func(archive *RawUploadArchiveStatus) {
				archive.Running = false
				archive.Stage = rawArchiveStageIdle
				archive.Error = err.Error()
			})
			return nil
		}
		chunk := uploaded[0]
		if err := archiveUploadedRawChunk(ctx, cfg, chunk); err != nil {
			updateRawArchiveState(func(archive *RawUploadArchiveStatus) {
				archive.Running = false
				archive.Error = err.Error()
			})
			_, _ = updateRawUploadChunkArchive(chunk.ID, func(current *RawUploadChunk) {
				current.ArchiveStatus = "error"
				current.ArchiveError = err.Error()
			})
			return err
		}
	}
	return nil
}

// RunRawUploadAutomationOnce runs one automatic prepare/upload/archive cycle.
// It is safe to call from multiple processes: only one process can own the
// cross-process raw-auto.lock at a time.
func RunRawUploadAutomationOnce(ctx context.Context) error {
	if !rawArchiveAutoMutex.TryLock() {
		return nil
	}
	defer rawArchiveAutoMutex.Unlock()
	err := runRawUploadAutomationLocked(ctx)
	if err != nil {
		updateRawArchiveState(func(status *RawUploadArchiveStatus) {
			status.Running = false
			status.Error = err.Error()
		})
	}
	return err
}
