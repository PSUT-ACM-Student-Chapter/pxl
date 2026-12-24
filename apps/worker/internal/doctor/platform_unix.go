//go:build !windows

package doctor

import (
	"os"
	"os/exec"
)

func isEffectiveRoot() bool {
	return os.Geteuid() == 0
}

func findTool(name string) (string, bool) {
	if p, err := exec.LookPath(name); err == nil {
		return p, true
	}
	if name == "python3" {
		if p, err := exec.LookPath("python"); err == nil {
			return p, true
		}
	}
	return "", false
}
