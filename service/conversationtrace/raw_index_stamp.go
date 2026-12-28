package conversationtrace

import (
	"errors"
	"os"
	"time"
)

type rawIndexStamp struct {
	exists  bool
	size    int64
	modTime time.Time
}

func readRawIndexStamp(path string) (rawIndexStamp, error) {
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return rawIndexStamp{}, nil
	}
	if err != nil {
		return rawIndexStamp{}, err
	}
	return rawIndexStamp{exists: true, size: info.Size(), modTime: info.ModTime()}, nil
}

func (stamp rawIndexStamp) matches(other rawIndexStamp) bool {
	if stamp.exists != other.exists {
		return false
	}
	if !stamp.exists {
		return true
	}
	return stamp.size == other.size && stamp.modTime.Equal(other.modTime)
}
