//go:build !windows

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"syscall"
)

func shutdownSignals() []os.Signal {
	return []os.Signal{syscall.SIGTERM, syscall.SIGINT}
}

func defaultCasDir() string {
	if os.Geteuid() == 0 {
		return "/var/lib/pxl-cas"
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return "/tmp/pxl-cas"
	}
	return home + "/.pxl-cas"
}

// acquireCasDirLock acquires an exclusive non-blocking flock on <casDir>/.pxl-worker.lock
// so two pxl-worker processes on the same host can never corrupt a shared --cas-dir.
func acquireCasDirLock(casDir string) (func(), error) {
	if err := os.MkdirAll(casDir, 0o700); err != nil {
		return nil, fmt.Errorf("create cas dir %s: %w", casDir, err)
	}
	lockPath := filepath.Join(casDir, ".pxl-worker.lock")
	f, err := os.OpenFile(lockPath, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, fmt.Errorf("open cas lock %s: %w", lockPath, err)
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		_ = f.Close()
		return nil, fmt.Errorf("cas-dir %s is already locked by another pxl-worker process (pass a distinct --cas-dir and --box-id-offset): %w", casDir, err)
	}
	return func() {
		_ = syscall.Flock(int(f.Fd()), syscall.LOCK_UN)
		_ = f.Close()
	}, nil
}
