package conversationtrace

import (
	"os"
	"path/filepath"
	"sync"

	"github.com/QuantumNous/new-api/common"
)

// rawDataMutex serializes a rawdata transaction across goroutines in this
// process and across all processes sharing the same rawdata directory.
type rawDataMutex struct {
	mu   sync.Mutex
	name string
	file *os.File
}

func newRawDataMutex(name string) *rawDataMutex {
	return &rawDataMutex{name: name}
}

func (m *rawDataMutex) Lock() {
	m.mu.Lock()
	if err := ensureRawDir(); err != nil {
		common.SysError("failed to prepare rawdata lock directory: " + err.Error())
		return
	}
	path := filepath.Join(RawDirectory(), m.name)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		common.SysError("failed to open rawdata lock file: " + err.Error())
		return
	}
	if err := lockFileExclusive(file); err != nil {
		_ = file.Close()
		common.SysError("failed to lock rawdata: " + err.Error())
		return
	}
	m.file = file
}

func (m *rawDataMutex) TryLock() bool {
	m.mu.Lock()
	if err := ensureRawDir(); err != nil {
		common.SysError("failed to prepare rawdata lock directory: " + err.Error())
		m.mu.Unlock()
		return false
	}
	path := filepath.Join(RawDirectory(), m.name)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		common.SysError("failed to open rawdata lock file: " + err.Error())
		m.mu.Unlock()
		return false
	}
	if err := tryLockFileExclusive(file); err != nil {
		_ = file.Close()
		m.mu.Unlock()
		return false
	}
	m.file = file
	return true
}

func (m *rawDataMutex) Unlock() {
	if m.file != nil {
		if err := unlockFile(m.file); err != nil {
			common.SysError("failed to unlock rawdata: " + err.Error())
		}
		_ = m.file.Close()
		m.file = nil
	}
	m.mu.Unlock()
}
