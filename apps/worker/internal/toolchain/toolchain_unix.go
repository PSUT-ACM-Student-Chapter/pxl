//go:build !windows

package toolchain

import (
	"os/exec"
)

// Bins holds resolved executable paths for supported contest languages.
type Bins struct {
	Gpp    string
	Javac  string
	Java   string
	Python string
}

// Resolve locates available contest compilers/runtimes in PATH.
func Resolve() Bins {
	bins := Bins{
		Gpp:    "g++",
		Javac:  "javac",
		Java:   "java",
		Python: "python3",
	}
	if p, ok := Find("g++"); ok {
		bins.Gpp = p
	}
	if p, ok := Find("javac"); ok {
		bins.Javac = p
	}
	if p, ok := Find("java"); ok {
		bins.Java = p
	}
	if p, ok := Find("python3"); ok {
		bins.Python = p
	}
	return bins
}

// Find looks up a compiler or runtime executable on Unix hosts.
func Find(name string) (string, bool) {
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

// ApplyEnv is a no-op on Unix where dynamic libraries resolve via standard system paths.
func ApplyEnv(_ *exec.Cmd, _ ...string) {}
