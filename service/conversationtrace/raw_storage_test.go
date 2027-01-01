package conversationtrace

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRawStorageStatusScansRecordsJsonlAndStaging(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	require.NoError(t, ensureRawUploadDir())

	dir := RawDirectory()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "rec-1.json"), make([]byte, 100), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "rec-2.json"), make([]byte, 250), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(dir, rawIndexName), []byte("{}"), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(dir, ".hidden.json"), make([]byte, 77), 0o600))

	jsonlDir := filepath.Join(rawUploadDir(), "2027-01-01", "model-a")
	require.NoError(t, os.MkdirAll(jsonlDir, 0o700))
	require.NoError(t, os.WriteFile(filepath.Join(jsonlDir, "a.jsonl"), make([]byte, 400), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(jsonlDir, "b.jsonl"), make([]byte, 160), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(rawUploadDir(), rawUploadPrepareStateName), []byte("{}"), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(jsonlDir, ".raw-upload-1.tmp"), make([]byte, 90), 0o600))

	status, err := GetRawStorageStatus()
	require.NoError(t, err)

	assert.Equal(t, dir, status.Path)
	assert.Equal(t, int64(350), status.RawRecordsBytes)
	assert.Equal(t, 2, status.RawRecordCount)
	assert.Equal(t, int64(560), status.JsonlFilesBytes)
	assert.Equal(t, 2, status.JsonlFileCount)
	assert.Equal(t, int64(90), status.ArchiveStagingBytes)
	assert.Equal(t, int64(1000), status.TrajectoryTotalBytes)
	assert.NotEmpty(t, status.UpdatedAt)
	assert.Greater(t, status.DiskTotalBytes, int64(0))
	assert.GreaterOrEqual(t, status.DiskFreeBytes, int64(0))
	assert.GreaterOrEqual(t, status.DiskUsedBytes, int64(0))
}

func TestRawStorageStatusMissingDirectoryReportsZero(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	require.NoError(t, os.RemoveAll(RawDirectory()))

	status, err := GetRawStorageStatus()
	require.NoError(t, err)
	assert.Zero(t, status.RawRecordsBytes)
	assert.Zero(t, status.RawRecordCount)
	assert.Zero(t, status.JsonlFilesBytes)
	assert.Zero(t, status.JsonlFileCount)
	assert.Zero(t, status.ArchiveStagingBytes)
	assert.Zero(t, status.TrajectoryTotalBytes)
	assert.NotEmpty(t, status.UpdatedAt)
}
