package conversationtrace

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func resetRawArchiveBrowseCache(t *testing.T) {
	t.Helper()
	reset := func() {
		rawArchiveBrowseCache.Lock()
		rawArchiveBrowseCache.loaded = false
		rawArchiveBrowseCache.at = time.Time{}
		rawArchiveBrowseCache.value = RawArchiveBrowse{}
		rawArchiveBrowseCache.Unlock()
	}
	reset()
	t.Cleanup(reset)
}

func TestRawArchiveInventoryParseDF(t *testing.T) {
	output := "Filesystem     1B-blocks       Used Available Capacity Mounted on\n" +
		"/dev/sda1      10000000000 4000000000 6000000000  40% /data\n" +
		rawArchiveListMarker + "\n" +
		"12000\t1704067200.123\t/data/archive/file-a.jsonl\n"

	total, used, free := parseRawArchiveDF(output)
	assert.Equal(t, int64(10_000_000_000), total)
	assert.Equal(t, int64(4_000_000_000), used)
	assert.Equal(t, int64(6_000_000_000), free)
}

func TestRawArchiveInventoryParseDFMalformed(t *testing.T) {
	output := "Filesystem     1B-blocks       Used Available Capacity Mounted on\n" +
		"not-a-number row here\n" +
		"/dev/sdb1      2000000000  500000000 1500000000  25% /backup\n"

	total, used, free := parseRawArchiveDF(output)
	assert.Equal(t, int64(2_000_000_000), total)
	assert.Equal(t, int64(500_000_000), used)
	assert.Equal(t, int64(1_500_000_000), free)
}

func TestRawArchiveInventoryParseFind(t *testing.T) {
	output := rawArchiveListMarker + "\n" +
		"12000\t1704067200.123\t/data/archive/2027-01-01/model-a/file-a.jsonl\n" +
		"9000\t1704067300.456\t/data/archive/2027-01-01/model-b/file-b.jsonl\n" +
		"malformed line without tabs\n" +
		"abc\t1704067200\t/data/archive/bad-size.jsonl\n" +
		"500\tnot-an-epoch\t/data/archive/bad-time.jsonl\n" +
		"-5\t1704067200\t/data/archive/negative.jsonl\n"

	entries := parseRawArchiveFindEntries(output)
	require.Len(t, entries, 2)

	assert.Equal(t, "file-a.jsonl", entries[0].name)
	assert.Equal(t, "/data/archive/2027-01-01/model-a/file-a.jsonl", entries[0].path)
	assert.Equal(t, int64(12000), entries[0].size)
	assert.Equal(t, int64(1704067200), entries[0].modified.Unix())

	assert.Equal(t, "file-b.jsonl", entries[1].name)
	assert.Equal(t, int64(9000), entries[1].size)
}

func TestRawArchiveInventoryAssembleCap(t *testing.T) {
	older := rawArchiveRemoteFile{name: "older.jsonl", path: "/data/older.jsonl", size: 100, modified: time.Unix(1704067200, 0).UTC()}
	newer := rawArchiveRemoteFile{name: "newer.jsonl", path: "/data/newer.jsonl", size: 250, modified: time.Unix(1704067300, 0).UTC()}
	middle := rawArchiveRemoteFile{name: "middle.jsonl", path: "/data/middle.jsonl", size: 75, modified: time.Unix(1704067250, 0).UTC()}

	files, totalFiles, totalBytes, latest := assembleRawArchiveFiles([]rawArchiveRemoteFile{older, newer, middle}, 500)
	require.Len(t, files, 3)
	assert.Equal(t, "newer.jsonl", files[0].Name)
	assert.Equal(t, "middle.jsonl", files[1].Name)
	assert.Equal(t, "older.jsonl", files[2].Name)
	assert.Equal(t, 3, totalFiles)
	assert.Equal(t, int64(425), totalBytes)
	require.NotNil(t, latest)
	assert.Equal(t, int64(1704067300), latest.Unix())

	capped, cappedTotal, cappedBytes, _ := assembleRawArchiveFiles([]rawArchiveRemoteFile{older, newer, middle}, 1)
	require.Len(t, capped, 1)
	assert.Equal(t, "newer.jsonl", capped[0].Name)
	assert.Equal(t, 3, cappedTotal)
	assert.Equal(t, int64(425), cappedBytes)
}

func setupRawArchiveBrowseFakeSSH(t *testing.T, remoteDir, mode string) string {
	t.Helper()
	root := t.TempDir()
	fakeBin := filepath.Join(root, "bin")
	keyPath := filepath.Join(root, "archive.key")
	knownHosts := filepath.Join(root, "known_hosts")
	counter := filepath.Join(root, "ssh-calls.txt")
	require.NoError(t, os.MkdirAll(fakeBin, 0o755))
	require.NoError(t, os.WriteFile(keyPath, []byte("test-key-material"), 0o600))
	require.NoError(t, os.WriteFile(knownHosts, []byte(""), 0o600))

	script := "#!/bin/sh\n" +
		"echo 1 >> \"$COUNTER\"\n" +
		"if [ \"$SSH_MODE\" = \"fail\" ]; then exit 1; fi\n" +
		"cmd=\"\"\n" +
		"for arg in \"$@\"; do cmd=\"$arg\"; done\n" +
		"exec sh -c \"$cmd\"\n"
	require.NoError(t, os.WriteFile(filepath.Join(fakeBin, "ssh"), []byte(script), 0o755))

	t.Setenv("PATH", fakeBin+":"+os.Getenv("PATH"))
	t.Setenv("COUNTER", counter)
	t.Setenv("SSH_MODE", mode)
	t.Setenv(rawArchiveConfigFileEnv, filepath.Join(root, "archive-config.json"))
	t.Setenv(rawArchiveHostEnv, "archive.example.test")
	t.Setenv(rawArchiveUserEnv, "root")
	t.Setenv(rawArchivePortEnv, "22")
	t.Setenv(rawArchiveKeyEnv, keyPath)
	t.Setenv(rawArchiveKnownHostsEnv, knownHosts)
	t.Setenv(rawArchiveDirEnv, remoteDir)
	return counter
}

func readFakeSSHCalls(t *testing.T, counter string) int {
	t.Helper()
	data, err := os.ReadFile(counter)
	if os.IsNotExist(err) {
		return 0
	}
	require.NoError(t, err)
	return len(strings.Split(strings.TrimSpace(string(data)), "\n"))
}

func TestArchiveBrowseNotConfigured(t *testing.T) {
	resetRawArchiveState(t)
	resetRawArchiveBrowseCache(t)

	root := t.TempDir()
	t.Setenv(rawArchiveConfigFileEnv, filepath.Join(root, "missing.json"))
	t.Setenv(rawArchiveHostEnv, "")
	t.Setenv(rawArchiveUserEnv, "root")
	t.Setenv(rawArchivePortEnv, "22")
	t.Setenv(rawArchiveKeyEnv, "")
	t.Setenv(rawArchiveKnownHostsEnv, "")
	t.Setenv(rawArchiveDirEnv, "/data/trajectory-archive")

	result, err := BrowseRawArchive(context.Background(), true)
	require.NoError(t, err)

	assert.False(t, result.Configured)
	assert.False(t, result.Reachable)
	assert.NotEmpty(t, result.RemotePath)
	assert.Empty(t, result.Files)
	assert.Equal(t, 0, result.TotalFiles)
	assert.Equal(t, int64(0), result.TotalBytes)
	assert.NotEmpty(t, result.ScannedAt)
}

func TestArchiveBrowseReachableAndCached(t *testing.T) {
	resetRawArchiveState(t)
	resetRawArchiveBrowseCache(t)
	t.Setenv(rawDirEnv, t.TempDir())
	require.NoError(t, ensureRawUploadDir())

	remoteDir := t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(remoteDir, "model-b"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(remoteDir, "file-a.jsonl"), make([]byte, 12000), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(remoteDir, "model-b", "file-b.jsonl"), make([]byte, 9000), 0o600))

	counter := setupRawArchiveBrowseFakeSSH(t, remoteDir, "ok")

	appendRawArchiveHistory(RawUploadArchiveRecord{
		FileName:    "file-a.jsonl",
		ArchiveSize: 12000,
	})
	appendRawArchiveHistory(RawUploadArchiveRecord{
		FileName:    "file-b.jsonl",
		ArchiveSize: 9000,
	})

	first, err := BrowseRawArchive(context.Background(), true)
	require.NoError(t, err)
	assert.True(t, first.Configured)
	assert.True(t, first.Reachable)
	assert.Equal(t, remoteDir, first.RemotePath)
	assert.Equal(t, 2, first.TotalFiles)
	assert.Equal(t, int64(21000), first.TotalBytes)
	assert.Len(t, first.Files, 2)
	assert.Greater(t, first.DiskTotalBytes, int64(0))
	assert.GreaterOrEqual(t, first.DiskFreeBytes, int64(0))
	assert.Equal(t, 2, first.TransferredFiles)
	assert.Equal(t, int64(21000), first.TransferredBytes)
	assert.NotEmpty(t, first.LatestModified)
	assert.NotEmpty(t, first.ScannedAt)

	// Second call without refresh must hit the 30s cache and not re-run SSH.
	second, err := BrowseRawArchive(context.Background(), false)
	require.NoError(t, err)
	assert.Equal(t, first.Files, second.Files)
	assert.Equal(t, 1, readFakeSSHCalls(t, counter))

	// refresh=true forces a fresh remote listing.
	_, err = BrowseRawArchive(context.Background(), true)
	require.NoError(t, err)
	assert.Equal(t, 2, readFakeSSHCalls(t, counter))
}

func TestArchiveBrowseUnreachableSanitizesError(t *testing.T) {
	resetRawArchiveState(t)
	resetRawArchiveBrowseCache(t)

	remoteDir := t.TempDir()
	keyPath := filepath.Join(t.TempDir(), "archive.key")
	require.NoError(t, os.WriteFile(keyPath, []byte("test-key-material"), 0o600))

	counter := setupRawArchiveBrowseFakeSSH(t, remoteDir, "fail")
	// Point the key at a real temp file; override the setup helper's key.
	t.Setenv(rawArchiveKeyEnv, keyPath)

	result, err := BrowseRawArchive(context.Background(), true)
	require.NoError(t, err)

	assert.True(t, result.Configured)
	assert.False(t, result.Reachable)
	assert.NotEmpty(t, result.Error)
	assert.Contains(t, result.Error, "archive server unreachable")
	assert.NotContains(t, result.Error, "test-key-material")
	assert.NotContains(t, result.Error, keyPath)
	assert.Empty(t, result.Files)
	assert.Equal(t, 1, readFakeSSHCalls(t, counter))
}
