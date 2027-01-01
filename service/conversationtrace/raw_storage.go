package conversationtrace

import (
	"os"
	"path/filepath"
	"strings"
	"time"
)

// RawStorageStatus reports the local rawdata directory occupancy and the free
// space of the filesystem that holds it. It backs GET /raw/storage.
type RawStorageStatus struct {
	Path                 string `json:"path"`
	DiskTotalBytes       int64  `json:"disk_total_bytes"`
	DiskUsedBytes        int64  `json:"disk_used_bytes"`
	DiskFreeBytes        int64  `json:"disk_free_bytes"`
	TrajectoryTotalBytes int64  `json:"trajectory_total_bytes"`
	RawRecordsBytes      int64  `json:"raw_records_bytes"`
	JsonlFilesBytes      int64  `json:"jsonl_files_bytes"`
	ArchiveStagingBytes  int64  `json:"archive_staging_bytes"`
	RawRecordCount       int    `json:"raw_record_count"`
	JsonlFileCount       int    `json:"jsonl_file_count"`
	UpdatedAt            string `json:"updated_at"`
}

// GetRawStorageStatus scans the rawdata directory for raw record JSON files,
// generated JSONL files and leftover staging files, and reports the filesystem
// space available on the same volume.
func GetRawStorageStatus() (RawStorageStatus, error) {
	path := RawDirectory()
	status := RawStorageStatus{
		Path:      path,
		UpdatedAt: time.Now().UTC().Format(time.RFC3339),
	}

	for probe := path; ; {
		if total, used, free, err := rawDiskSpace(probe); err == nil {
			status.DiskTotalBytes = total
			status.DiskUsedBytes = used
			status.DiskFreeBytes = free
			break
		}
		parent := filepath.Dir(probe)
		if parent == probe {
			break
		}
		probe = parent
	}

	recordsBytes, recordsCount := scanRawRecordFiles(path)
	jsonlBytes, jsonlCount, stagingBytes := scanRawUploadTree(rawUploadDir())

	status.RawRecordsBytes = recordsBytes
	status.RawRecordCount = recordsCount
	status.JsonlFilesBytes = jsonlBytes
	status.JsonlFileCount = jsonlCount
	status.ArchiveStagingBytes = stagingBytes
	status.TrajectoryTotalBytes = recordsBytes + jsonlBytes + stagingBytes
	return status, nil
}

// scanRawRecordFiles sums the top-level raw record JSON files in the rawdata
// directory. The index file and hidden/state files are excluded.
func scanRawRecordFiles(dir string) (bytes int64, count int) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return 0, 0
	}
	for _, entry := range entries {
		if entry.IsDir() || entry.Type()&os.ModeSymlink != 0 {
			continue
		}
		name := entry.Name()
		if strings.HasPrefix(name, ".") || name == rawIndexName {
			continue
		}
		if !strings.HasSuffix(name, ".json") {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		bytes += info.Size()
		count++
	}
	return bytes, count
}

// scanRawUploadTree walks the upload staging directory. Regular *.jsonl files
// are the generated JSONL chunks; other non-state regular files (for example
// interrupted *.tmp preparation files) count as archive staging bytes.
func scanRawUploadTree(dir string) (jsonlBytes int64, jsonlCount int, stagingBytes int64) {
	_ = filepath.WalkDir(dir, func(path string, entry os.DirEntry, err error) error {
		if err != nil || entry.IsDir() || entry.Type()&os.ModeSymlink != 0 {
			return nil
		}
		name := entry.Name()
		info, err := entry.Info()
		if err != nil {
			return nil
		}
		switch {
		case strings.HasSuffix(name, ".jsonl"):
			jsonlBytes += info.Size()
			jsonlCount++
		case strings.HasSuffix(name, ".json"):
			// Upload/archive state and index files are service metadata, not
			// trajectory data.
		default:
			stagingBytes += info.Size()
		}
		return nil
	})
	return jsonlBytes, jsonlCount, stagingBytes
}
