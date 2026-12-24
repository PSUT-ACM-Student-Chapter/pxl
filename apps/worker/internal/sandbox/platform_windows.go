//go:build windows

package sandbox

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

type toolchainBins struct {
	gpp    string
	javac  string
	java   string
	python string
}

var (
	kernel32                      = syscall.NewLazyDLL("kernel32.dll")
	procCreateJobObjectW          = kernel32.NewProc("CreateJobObjectW")
	procSetInformationJobObject   = kernel32.NewProc("SetInformationJobObject")
	procAssignProcessToJobObject  = kernel32.NewProc("AssignProcessToJobObject")
	procTerminateJobObject        = kernel32.NewProc("TerminateJobObject")
	procOpenProcess               = kernel32.NewProc("OpenProcess")
	procCloseHandle               = kernel32.NewProc("CloseHandle")
)

const (
	jobObjectExtendedLimitInformation = 9
	jobObjectLimitKillOnJobClose      = 0x00002000
	processSetQuota                   = 0x0100
	processTerminate                  = 0x0001
)

type ioCounters struct {
	ReadOperationCount  uint64
	WriteOperationCount uint64
	OtherOperationCount uint64
	ReadTransferCount   uint64
	WriteTransferCount  uint64
	OtherTransferCount  uint64
}

type jobObjectBasicLimitInformation struct {
	PerProcessUserTimeLimit int64
	PerJobUserTimeLimit     int64
	LimitFlags              uint32
	MinimumWorkingSetSize   uintptr
	MaximumWorkingSetSize   uintptr
	ActiveProcessLimit      uint32
	Affinity                uintptr
	PriorityClass           uint32
	SchedulingClass         uint32
}

type jobObjectExtendedLimitInfo struct {
	BasicLimitInformation jobObjectBasicLimitInformation
	IoInfo                ioCounters
	ProcessMemoryLimit    uintptr
	JobMemoryLimit        uintptr
	PeakProcessMemoryUsed uintptr
	PeakJobMemoryUsed     uintptr
}

func resolveToolchain() toolchainBins {
	tools := toolchainBins{
		gpp:    "g++",
		javac:  "javac",
		java:   "java",
		python: "python",
	}

	if p := findWindowsTool([]string{"g++.exe", "g++"}, windowsGppSearchDirs()); p != "" {
		tools.gpp = p
	}
	if p := findWindowsTool([]string{"javac.exe", "javac"}, windowsJavaSearchDirs()); p != "" {
		tools.javac = p
	}
	if p := findWindowsTool([]string{"java.exe", "java"}, windowsJavaSearchDirs()); p != "" {
		tools.java = p
	}
	// Prefer python3 / python, skipping Windows Store alias stubs when real Python exists.
	if p := findWindowsTool([]string{"python3.exe", "python.exe", "python3", "python"}, windowsPythonSearchDirs()); p != "" {
		tools.python = p
	}
	return tools
}

func findWindowsTool(names []string, extraDirs []string) string {
	for _, name := range names {
		if p, err := exec.LookPath(name); err == nil && !isWindowsAppsStub(p) {
			return p
		}
	}
	for _, dir := range extraDirs {
		if dir == "" {
			continue
		}
		for _, name := range names {
			candidate := filepath.Join(dir, name)
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				return candidate
			}
		}
	}
	return ""
}

func isWindowsAppsStub(p string) bool {
	lower := strings.ToLower(filepath.Clean(p))
	return strings.Contains(lower, `\microsoft\windowsapps\python`)
}

func windowsExtraToolchainDirs() []string {
	var dirs []string
	if envDir := strings.TrimSpace(os.Getenv("PXL_TOOLCHAIN_DIR")); envDir != "" {
		dirs = append(dirs, envDir, filepath.Join(envDir, "bin"))
	}
	return dirs
}

func windowsGppSearchDirs() []string {
	dirs := windowsExtraToolchainDirs()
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
	return dirs
}

func windowsJavaSearchDirs() []string {
	dirs := windowsExtraToolchainDirs()
	if javaHome := strings.TrimSpace(os.Getenv("JAVA_HOME")); javaHome != "" {
		dirs = append(dirs, filepath.Join(javaHome, "bin"))
	}
	return dirs
}

func windowsPythonSearchDirs() []string {
	dirs := windowsExtraToolchainDirs()
	if localApp := strings.TrimSpace(os.Getenv("LOCALAPPDATA")); localApp != "" {
		if matches, err := filepath.Glob(filepath.Join(localApp, "Programs", "Python", "Python*")); err == nil {
			dirs = append(dirs, matches...)
		}
	}
	if matches, err := filepath.Glob(`C:\Python3*`); err == nil {
		dirs = append(dirs, matches...)
	}
	return dirs
}

func cppBinaryName() string {
	return "main.exe"
}

// applyToolchainEnv prepends any resolved absolute toolchain directories (e.g. MinGW/MSYS2/CodeBlocks)
// onto cmd.Env PATH so both g++.exe and compiled main.exe can load libstdc++-6.dll / libwinpthread-1.dll.
func applyToolchainEnv(cmd *exec.Cmd, tools toolchainBins) {
	seen := make(map[string]struct{}, 4)
	var extra []string
	for _, bin := range []string{tools.gpp, tools.javac, tools.java, tools.python} {
		if !filepath.IsAbs(bin) {
			continue
		}
		dir := filepath.Dir(bin)
		key := strings.ToLower(dir)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		extra = append(extra, dir)
	}
	if len(extra) == 0 {
		return
	}
	prefix := strings.Join(extra, string(os.PathListSeparator))
	env := os.Environ()
	updated := false
	for i, kv := range env {
		if len(kv) >= 5 && strings.EqualFold(kv[:5], "PATH=") {
			env[i] = kv[:5] + prefix + string(os.PathListSeparator) + kv[5:]
			updated = true
			break
		}
	}
	if !updated {
		env = append(env, "PATH="+prefix)
	}
	cmd.Env = env
}

func prepareCmdForGroupKill(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}

// runWithProcessGroupKill assigns the child process to a Windows Job Object configured with
// JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE so timed-out or canceled runs cleanly terminate the
// entire process tree on Windows without needing WSL2 or Docker.
func runWithProcessGroupKill(ctx context.Context, cmd *exec.Cmd) error {
	jobHandle := createKillOnCloseJob()
	if jobHandle != 0 {
		defer closeWinHandle(jobHandle)
	}

	if err := cmd.Start(); err != nil {
		return err
	}

	jobAssigned := false
	if jobHandle != 0 && cmd.Process != nil {
		if procHandle := openProcessForJob(cmd.Process.Pid); procHandle != 0 {
			ok, _, _ := procAssignProcessToJobObject.Call(jobHandle, procHandle)
			jobAssigned = ok != 0
			closeWinHandle(procHandle)
		}
	}

	done := make(chan error, 1)
	go func() {
		done <- cmd.Wait()
	}()

	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		if jobAssigned && jobHandle != 0 {
			_, _, _ = procTerminateJobObject.Call(jobHandle, 1)
		} else if cmd.Process != nil {
			// Fallback when host blocks nested Job Object assignment: terminate whole process tree via taskkill.
			_ = exec.Command("taskkill", "/T", "/F", "/PID", fmt.Sprintf("%d", cmd.Process.Pid)).Run()
		}
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
		return <-done
	}
}

func createKillOnCloseJob() uintptr {
	h, _, _ := procCreateJobObjectW.Call(0, 0)
	if h == 0 {
		return 0
	}
	var info jobObjectExtendedLimitInfo
	info.BasicLimitInformation.LimitFlags = jobObjectLimitKillOnJobClose
	ok, _, _ := procSetInformationJobObject.Call(
		h,
		uintptr(jobObjectExtendedLimitInformation),
		uintptr(unsafe.Pointer(&info)),
		unsafe.Sizeof(info),
	)
	if ok == 0 {
		closeWinHandle(h)
		return 0
	}
	return h
}

func openProcessForJob(pid int) uintptr {
	h, _, _ := procOpenProcess.Call(
		uintptr(processSetQuota|processTerminate),
		0,
		uintptr(pid),
	)
	return h
}

func closeWinHandle(h uintptr) {
	if h != 0 {
		_, _, _ = procCloseHandle.Call(h)
	}
}

func copyRegularNoFollow(src, dst string, mode os.FileMode) error {
	info, err := os.Lstat(src)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
		return fmt.Errorf("refusing to copy non-regular file %s", src)
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}

// removeAllWritable clears Windows read-only attributes before removing staged directories.
func removeAllWritable(path string) error {
	_ = filepath.WalkDir(path, func(p string, d os.DirEntry, err error) error {
		if err == nil {
			if d.IsDir() {
				_ = os.Chmod(p, 0o700)
			} else {
				_ = os.Chmod(p, 0o600)
			}
		}
		return nil
	})
	return os.RemoveAll(path)
}
