//go:build windows

package doctor

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func isEffectiveRoot() bool {
	return false
}

func findTool(name string) (string, bool) {
	candidates := []string{name + ".exe", name}
	if name == "python3" {
		candidates = []string{"python3.exe", "python.exe", "python3", "python"}
	}
	for _, c := range candidates {
		if p, err := exec.LookPath(c); err == nil && !isWindowsAppsStub(p) {
			return p, true
		}
	}
	var dirs []string
	if envDir := strings.TrimSpace(os.Getenv("PXL_TOOLCHAIN_DIR")); envDir != "" {
		dirs = append(dirs, envDir, filepath.Join(envDir, "bin"))
	}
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
	for _, dir := range dirs {
		for _, c := range candidates {
			p := filepath.Join(dir, c)
			if info, err := os.Stat(p); err == nil && !info.IsDir() {
				return p, true
			}
		}
	}
	return "", false
}

func isWindowsAppsStub(p string) bool {
	lower := strings.ToLower(filepath.Clean(p))
	return strings.Contains(lower, `\microsoft\windowsapps\python`)
}
