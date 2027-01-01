//go:build unix

package conversationtrace

import "syscall"

// rawDiskSpace reports the total, used and free bytes of the filesystem holding
// path. Free uses available bytes (Bavail) and used is clamped at zero.
func rawDiskSpace(path string) (total, used, free int64, err error) {
	var stat syscall.Statfs_t
	if err = syscall.Statfs(path, &stat); err != nil {
		return 0, 0, 0, err
	}
	bsize := uint64(stat.Bsize)
	total = int64(uint64(stat.Blocks) * bsize)
	free = int64(uint64(stat.Bavail) * bsize)
	used = total - free
	if used < 0 {
		used = 0
	}
	return total, used, free, nil
}
