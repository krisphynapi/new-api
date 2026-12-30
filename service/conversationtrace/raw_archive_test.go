package conversationtrace

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func resetRawArchiveState(t *testing.T) {
	t.Helper()
	reset := func() {
		rawArchiveState.Lock()
		rawArchiveState.loaded = false
		rawArchiveState.status = RawUploadArchiveStatus{}
		rawArchiveState.Unlock()
		rawArchiveHistoryMu.Lock()
		rawArchiveHistory = nil
		rawArchiveHistoryMu.Unlock()
	}
	reset()
	t.Cleanup(reset)
}

func writeRawArchiveTestScript(t *testing.T, path, content string) {
	t.Helper()
	require.NoError(t, os.WriteFile(path, []byte(content), 0o755))
}

func setupRawArchiveTestEnvironment(t *testing.T) (remoteDir, tgStore string) {
	t.Helper()
	root := t.TempDir()
	fakeBin := filepath.Join(root, "bin")
	remoteDir = filepath.Join(root, "remote-archive")
	tgStore = filepath.Join(root, "tg-store")
	keyPath := filepath.Join(root, "archive.key")
	knownHosts := filepath.Join(root, "known_hosts")
	envFile := filepath.Join(root, "tgvault.env")
	tgDataDir := filepath.Join(root, "tgvault-data")
	tgBin := filepath.Join(fakeBin, "tgvault")
	require.NoError(t, os.MkdirAll(fakeBin, 0o755))
	require.NoError(t, os.WriteFile(keyPath, []byte("test-key"), 0o600))
	require.NoError(t, os.WriteFile(knownHosts, []byte(""), 0o600))
	require.NoError(t, os.WriteFile(envFile, []byte("TGVAULT_BOT_TOKEN=test\nTGVAULT_PASSPHRASE=test\n"), 0o600))

	writeRawArchiveTestScript(t, filepath.Join(fakeBin, "ssh"), `#!/bin/sh
cmd=""
for arg in "$@"; do cmd="$arg"; done
exec sh -c "$cmd"
`)
	writeRawArchiveTestScript(t, filepath.Join(fakeBin, "rsync"), `#!/bin/sh
prev=""
last=""
for arg in "$@"; do
  prev="$last"
  last="$arg"
done
dest="${last#*:}"
mkdir -p "$dest"
cp "$prev" "$dest/$(basename "$prev")"
`)
	writeRawArchiveTestScript(t, tgBin, `#!/bin/sh
while [ $# -gt 0 ]; do
  case "$1" in
    --data) shift 2;;
    *) break;;
  esac
done
cmd="$1"
shift
store="${FAKE_TGVAULT_STORE:?}"
case "$cmd" in
  stat)
    remote="$1"
    local="$store/$(basename "$remote")"
    if [ ! -f "$local" ]; then
      echo "not found" >&2
      exit 1
    fi
    size=$(stat -c %s "$local")
    sha=$(sha256sum "$local" | cut -d' ' -f1)
    printf 'Path: %s\nType: file\nStatus: complete\nSize: %s bytes\nSHA-256: %s\n' "$remote" "$size" "$sha"
    ;;
  put)
    if [ "$1" != "--encrypt" ] || [ -z "$2" ] || [ -z "$3" ]; then
      echo "bad put args" >&2
      exit 2
    fi
    src="$2"
    remote="$3"
    mkdir -p "$store"
    cp "$src" "$store/$(basename "$remote")"
    echo "uploaded"
    ;;
  *)
    echo "unsupported command $cmd" >&2
    exit 3
    ;;
esac
`)

	t.Setenv("PATH", fakeBin+":"+os.Getenv("PATH"))
	t.Setenv("FAKE_TGVAULT_STORE", tgStore)
	t.Setenv(rawArchiveConfigFileEnv, filepath.Join(root, "archive-config.json"))
	t.Setenv(rawArchiveHostEnv, "archive.example.test")
	t.Setenv(rawArchiveUserEnv, "root")
	t.Setenv(rawArchivePortEnv, "22")
	t.Setenv(rawArchiveKeyEnv, keyPath)
	t.Setenv(rawArchiveKnownHostsEnv, knownHosts)
	t.Setenv(rawArchiveDirEnv, remoteDir)
	t.Setenv(rawArchiveTgvaultBinEnv, tgBin)
	t.Setenv(rawArchiveTgvaultEnvFileEnv, envFile)
	t.Setenv(rawArchiveTgvaultDataEnv, tgDataDir)
	t.Setenv(rawArchiveTgvaultRemoteEnv, "/轨迹备份")
	t.Setenv(rawArchiveAutoDeleteEnv, "true")
	return remoteDir, tgStore
}

func TestRawArchiveStateReloadsFromDiskAndTracksProgress(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	resetRawArchiveState(t)
	require.NoError(t, ensureRawUploadDir())

	updateRawArchiveState(func(status *RawUploadArchiveStatus) {
		status.Running = true
		status.Stage = rawArchiveStageCompressing
		status.ChunkID = "chunk-1"
		status.FileName = "model-2026-12-30.jsonl"
	})
	updateRawArchiveProgress(50, 100)

	// Simulate another process (the worker) advancing archive-state.json.
	diskStatus := RawUploadArchiveStatus{
		Running:            true,
		Stage:              rawArchiveStageTransferring,
		ChunkID:            "chunk-1",
		FileName:           "model-2026-12-30.jsonl",
		ProgressBytes:      25,
		ProgressTotalBytes: 100,
		ProgressPercent:    25,
	}
	data, err := common.Marshal(diskStatus)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(rawArchiveStatePath(), data, 0o600))

	rawArchiveState.Lock()
	got := loadRawArchiveStateLocked()
	rawArchiveState.Unlock()
	assert.Equal(t, rawArchiveStageTransferring, got.Stage)
	assert.Equal(t, int64(25), got.ProgressBytes)
	assert.Equal(t, int64(100), got.ProgressTotalBytes)
	assert.InDelta(t, 25.0, got.ProgressPercent, 0.001)

	updateRawArchiveState(func(status *RawUploadArchiveStatus) {
		status.TGPath = "/轨迹备份/model-2026-12-30.tar.xz"
	})
	status := loadRawArchiveStateLockedForTest()
	assert.Equal(t, rawArchiveStageTransferring, status.Stage)
	assert.Equal(t, int64(25), status.ProgressBytes)
}

func loadRawArchiveStateLockedForTest() RawUploadArchiveStatus {
	rawArchiveState.Lock()
	defer rawArchiveState.Unlock()
	return loadRawArchiveStateLocked()
}

func TestRunRawUploadAutomationOnceUploadsAndArchivesChunk(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	resetRawArchiveState(t)
	setRawSettings(t, ModeRawdata)
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 1
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })

	var s3Requests int
	s3Server := newRawUploadTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		s3Requests++
		w.Header().Set("ETag", `"etag-auto"`)
		w.WriteHeader(http.StatusOK)
	})
	setRawUploadSettingsForTest(t, rawUploadTestSettings(s3Server.URL))
	remoteDir, tgStore := setupRawArchiveTestEnvironment(t)

	dayStart, date, _, _ := rawUploadTestDay()
	recordID := "5a000000-0000-4000-8000-000000000001"
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, recordID, "model-auto", dayStart.Add(time.Hour).UTC(), "payload"), "alice"))

	require.NoError(t, RunRawUploadAutomationOnce(context.Background()))

	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	assert.Empty(t, status.Chunks)
	assert.Equal(t, 0, status.Summary.UnexportedRecords)
	assert.Equal(t, 0, status.Summary.UploadedRecords)
	assert.True(t, status.Archive.Configured)
	assert.False(t, status.Archive.Running)
	assert.Empty(t, status.Archive.Error)
	require.Len(t, status.Archive.History, 1)
	assert.Equal(t, rawArchiveStatusVerified, status.Archive.History[0].Status)
	assert.NotEmpty(t, status.Archive.History[0].ChunkID)
	assert.Equal(t, "/轨迹备份/model-auto-"+date+".tar.xz", status.Archive.History[0].TGPath)
	assert.Positive(t, s3Requests)

	archiveName := "model-auto-" + date + ".tar.xz"
	remoteArchive := filepath.Join(remoteDir, archiveName)
	info, err := os.Stat(remoteArchive)
	require.NoError(t, err)
	assert.Equal(t, status.Archive.History[0].ArchiveSize, info.Size())
	_, err = os.Stat(filepath.Join(tgStore, archiveName))
	require.NoError(t, err)
	_, err = os.Stat(filepath.Join(RawDirectory(), recordID+".json"))
	assert.ErrorIs(t, err, os.ErrNotExist)
	localChunkPath := filepath.Join(rawUploadDir(), date, "model-auto", "model-auto-"+date+".jsonl")
	_, err = os.Stat(localChunkPath)
	assert.ErrorIs(t, err, os.ErrNotExist)
	_, err = os.Stat(strings.TrimSuffix(localChunkPath, ".jsonl") + ".tar.xz")
	assert.ErrorIs(t, err, os.ErrNotExist)
}

func TestRawArchiveConfigValidationAndStatus(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	resetRawArchiveState(t)
	t.Setenv(rawArchiveConfigFileEnv, filepath.Join(t.TempDir(), "missing.json"))
	t.Setenv(rawArchiveHostEnv, "")
	cfg := loadRawArchiveConfig()
	assert.False(t, cfg.Configured())
	assert.Error(t, cfg.Validate())

	root := t.TempDir()
	keyPath := filepath.Join(root, "key")
	require.NoError(t, os.WriteFile(keyPath, []byte("key"), 0o600))
	t.Setenv(rawArchiveHostEnv, "archive.example.test")
	t.Setenv(rawArchiveKeyEnv, keyPath)
	t.Setenv(rawArchiveKnownHostsEnv, filepath.Join(root, "known_hosts"))
	t.Setenv(rawArchiveDirEnv, "/data/trajectory-archive")
	cfg = loadRawArchiveConfig()
	require.NoError(t, cfg.Validate())
	status := getRawUploadArchiveStatus(cfg)
	assert.True(t, status.Configured)
}

func TestRawArchiveConfigFile(t *testing.T) {
	root := t.TempDir()
	keyPath := filepath.Join(root, "key")
	knownHosts := filepath.Join(root, "known_hosts")
	require.NoError(t, os.WriteFile(keyPath, []byte("key"), 0o600))
	require.NoError(t, os.WriteFile(knownHosts, []byte(""), 0o600))
	configPath := filepath.Join(root, "config.json")
	require.NoError(t, os.WriteFile(configPath, []byte(`{
		"host": "archive.example.test",
		"user": "root",
		"port": "49842",
		"key": "`+keyPath+`",
		"known_hosts": "`+knownHosts+`",
		"remote_dir": "/data/trajectory-archive",
		"auto_delete": false
	}`), 0o600))
	t.Setenv(rawArchiveConfigFileEnv, configPath)
	t.Setenv(rawArchiveHostEnv, "")
	t.Setenv(rawArchiveKeyEnv, "")
	t.Setenv(rawArchiveKnownHostsEnv, "")
	t.Setenv(rawArchivePortEnv, "")
	t.Setenv(rawArchiveAutoDeleteEnv, "")
	cfg := loadRawArchiveConfig()
	require.NoError(t, cfg.Validate())
	assert.Equal(t, "49842", cfg.Port)
	assert.False(t, cfg.AutoDelete)
	t.Setenv(rawArchiveHostEnv, "override.example.test")
	cfg = loadRawArchiveConfig()
	assert.Equal(t, "override.example.test", cfg.Host)
}

func TestRawArchiveAutoDeleteSettingOverride(t *testing.T) {
	root := t.TempDir()
	keyPath := filepath.Join(root, "key")
	knownHosts := filepath.Join(root, "known_hosts")
	require.NoError(t, os.WriteFile(keyPath, []byte("key"), 0o600))
	require.NoError(t, os.WriteFile(knownHosts, []byte(""), 0o600))
	configPath := filepath.Join(root, "config.json")
	require.NoError(t, os.WriteFile(configPath, []byte(`{
		"host": "archive.example.test",
		"user": "root",
		"port": "49842",
		"key": "`+keyPath+`",
		"known_hosts": "`+knownHosts+`",
		"remote_dir": "/data/trajectory-archive",
		"auto_delete": true
	}`), 0o600))
	t.Setenv(rawArchiveConfigFileEnv, configPath)
	t.Setenv(rawArchiveAutoDeleteEnv, "")
	t.Setenv(rawDirEnv, root)
	assert.True(t, loadRawArchiveConfig().AutoDelete)
	status, err := SaveRawUploadArchiveSettings(false)
	require.NoError(t, err)
	assert.False(t, status.AutoDelete)
	assert.False(t, loadRawArchiveConfig().AutoDelete)
	status, err = SaveRawUploadArchiveSettings(true)
	require.NoError(t, err)
	assert.True(t, status.AutoDelete)
	assert.True(t, loadRawArchiveConfig().AutoDelete)
}
