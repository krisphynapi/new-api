//go:build !unix

package conversationtrace

// rawDiskSpace is unavailable on non-Unix platforms; callers treat zero
// space figures as "unknown".
func rawDiskSpace(path string) (total, used, free int64, err error) {
	return 0, 0, 0, nil
}
