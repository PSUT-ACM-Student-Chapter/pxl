//go:build !windows

package toolchain

import (
	"os"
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

// ApplyEnv sets a strict allowlisted environment on untrusted compile/run/checker
// commands so host secrets such as PXL_WORKER_TOKEN can never leak in process_dev mode.
func ApplyEnv(cmd *exec.Cmd, _ ...string) {
	pathVal := os.Getenv("PATH")
	if pathVal == "" {
		pathVal = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
	}
	env := []string{
		"PATH=" + pathVal,
		"LANG=C.UTF-8",
		"LC_ALL=C.UTF-8",
	}
	for _, key := range []string{"TMPDIR", "HOME"} {
		if v := os.Getenv(key); v != "" {
			env = append(env, key+"="+v)
		}
	}
	cmd.Env = env
}
