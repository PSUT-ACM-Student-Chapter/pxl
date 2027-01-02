//go:build windows

package toolchain

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// Bins holds resolved executable paths for supported contest languages.
type Bins struct {
	Gpp    string
	Javac  string
	Java   string
	Python string
}

// Resolve locates available contest compilers/runtimes in PATH, PXL_TOOLCHAIN_DIR,
// and common Windows university lab installation directories.
func Resolve() Bins {
	bins := Bins{
		Gpp:    "g++",
		Javac:  "javac",
		Java:   "java",
		Python: "python",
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

// Find looks up a compiler or runtime executable on Windows, skipping Windows Store Python
// alias stubs and checking PXL_TOOLCHAIN_DIR plus standard lab install directories.
func Find(name string) (string, bool) {
	candidates := []string{name + ".exe", name}
	if name == "python3" {
		candidates = []string{"python3.exe", "python.exe", "python3", "python"}
	}
	for _, c := range candidates {
		if p, err := exec.LookPath(c); err == nil && !isWindowsAppsStub(p) {
			if abs, absErr := filepath.Abs(p); absErr == nil {
				return abs, true
			}
			return p, true
		}
	}
	for _, dir := range searchDirsFor(name) {
		if dir == "" {
			continue
		}
		for _, c := range candidates {
			p := filepath.Join(dir, c)
			if info, err := os.Stat(p); err == nil && !info.IsDir() {
				if abs, absErr := filepath.Abs(p); absErr == nil {
					return abs, true
				}
				return p, true
			}
		}
	}
	return "", false
}

// ApplyEnv prepends the parent directories of resolved absolute tool paths onto cmd.Env PATH
// so off-PATH MinGW/MSYS2/CodeBlocks compilers and compiled binaries load runtime DLLs cleanly.
func ApplyEnv(cmd *exec.Cmd, toolPaths ...string) {
	seen := make(map[string]struct{}, len(toolPaths))
	var extra []string
	for _, bin := range toolPaths {
		if bin == "" {
			continue
		}
		if !filepath.IsAbs(bin) {
			// Skip bare command names like "g++"; only normalize paths that include a separator.
			if !strings.ContainsAny(bin, `/\`) {
				continue
			}
			abs, err := filepath.Abs(bin)
			if err != nil {
				continue
			}
			bin = abs
		}
		dir := filepath.Dir(bin)
		key := strings.ToLower(dir)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		extra = append(extra, dir)
	}
	baseEnv := allowlistedWindowsEnv()
	if len(extra) == 0 {
		cmd.Env = baseEnv
		return
	}
	cmd.Env = prependPath(baseEnv, extra)
}

func allowlistedWindowsEnv() []string {
	allow := []string{
		"PATH",
		"SYSTEMROOT",
		"WINDIR",
		"COMSPEC",
		"PATHEXT",
		"TEMP",
		"TMP",
		"OS",
		"NUMBER_OF_PROCESSORS",
		"PROCESSOR_ARCHITECTURE",
		"SYSTEMDRIVE",
	}
	env := make([]string, 0, len(allow))
	for _, key := range allow {
		if v := os.Getenv(key); v != "" {
			env = append(env, key+"="+v)
		}
	}
	return env
}

func prependPath(baseEnv []string, extraDirs []string) []string {
	prefix := strings.Join(extraDirs, string(os.PathListSeparator))
	env := make([]string, len(baseEnv))
	copy(env, baseEnv)
	for i, kv := range env {
		if len(kv) >= 5 && strings.EqualFold(kv[:5], "PATH=") {
			env[i] = kv[:5] + prefix + string(os.PathListSeparator) + kv[5:]
			return env
		}
	}
	return append(env, "PATH="+prefix)
}

func isWindowsAppsStub(p string) bool {
	lower := strings.ToLower(filepath.Clean(p))
	return strings.Contains(lower, `\microsoft\windowsapps\python`)
}

func extraToolchainDirs() []string {
	var dirs []string
	if envDir := strings.TrimSpace(os.Getenv("PXL_TOOLCHAIN_DIR")); envDir != "" {
		if abs, err := filepath.Abs(envDir); err == nil {
			envDir = abs
		}
		dirs = append(dirs, envDir, filepath.Join(envDir, "bin"))
	}
	return dirs
}

func searchDirsFor(name string) []string {
	dirs := extraToolchainDirs()
	switch name {
	case "g++":
		dirs = append(dirs,
			`C:\msys64\ucrt64\bin`,
			`C:\msys64\mingw64\bin`,
			`C:\MinGW\bin`,
			`C:\TDM-GCC-64\bin`,
			`C:\Program Files\CodeBlocks\MinGW\bin`,
			`C:\Program Files (x86)\CodeBlocks\MinGW\bin`,
			`C:\Program Files (x86)\Dev-Cpp\MinGW64\bin`,
			`C:\Program Files\mingw-w64\bin`,
		)
	case "javac", "java":
		if javaHome := strings.TrimSpace(os.Getenv("JAVA_HOME")); javaHome != "" {
			dirs = append(dirs, filepath.Join(javaHome, "bin"))
		}
	case "python3":
		if localApp := strings.TrimSpace(os.Getenv("LOCALAPPDATA")); localApp != "" {
			if matches, err := filepath.Glob(filepath.Join(localApp, "Programs", "Python", "Python*")); err == nil {
				dirs = append(dirs, matches...)
			}
		}
		if matches, err := filepath.Glob(`C:\Python3*`); err == nil {
			dirs = append(dirs, matches...)
		}
	}
	return dirs
}
