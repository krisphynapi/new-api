//go:build !unix

package conversationtrace

import "os"

func lockFileExclusive(*os.File) error { return nil }

func tryLockFileExclusive(*os.File) error { return nil }

func unlockFile(*os.File) error { return nil }
