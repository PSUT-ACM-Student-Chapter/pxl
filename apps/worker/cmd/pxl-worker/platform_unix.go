//go:build !windows

package main

import (
	"os"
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
