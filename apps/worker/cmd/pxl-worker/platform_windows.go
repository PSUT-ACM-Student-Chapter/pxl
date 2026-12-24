//go:build windows

package main

import (
	"os"
	"path/filepath"
	"strings"
)

func shutdownSignals() []os.Signal {
	return []os.Signal{os.Interrupt}
}

func defaultCasDir() string {
	if localApp := strings.TrimSpace(os.Getenv("LOCALAPPDATA")); localApp != "" {
		return filepath.Join(localApp, "pxl-cas")
	}
	return filepath.Join(os.TempDir(), "pxl-cas")
}
