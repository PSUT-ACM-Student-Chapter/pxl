//go:build windows

package sandbox

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

var (
	kernel32                     = syscall.NewLazyDLL("kernel32.dll")
	procCreateJobObjectW         = kernel32.NewProc("CreateJobObjectW")
	procSetInformationJobObject  = kernel32.NewProc("SetInformationJobObject")
	procAssignProcessToJobObject = kernel32.NewProc("AssignProcessToJobObject")
	procTerminateJobObject       = kernel32.NewProc("TerminateJobObject")
	procOpenProcess              = kernel32.NewProc("OpenProcess")
	procCloseHandle              = kernel32.NewProc("CloseHandle")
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

func cppBinaryName() string {
	return "main.exe"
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
	const (
		jobObjectLimitActiveProcess = 0x00000008
		jobObjectLimitJobMemory     = 0x00000200
		defaultJobMemoryBytes       = 2 * 1024 * 1024 * 1024 // 2 GiB ceiling for process_dev safety (allows JVM/1 GiB C++)
		defaultActiveProcessLimit   = 32
	)
	var info jobObjectExtendedLimitInfo
	info.BasicLimitInformation.LimitFlags = jobObjectLimitKillOnJobClose | jobObjectLimitActiveProcess | jobObjectLimitJobMemory
	info.BasicLimitInformation.ActiveProcessLimit = defaultActiveProcessLimit
	info.JobMemoryLimit = defaultJobMemoryBytes
	ok, _, _ := procSetInformationJobObject.Call(
		h,
		uintptr(jobObjectExtendedLimitInformation),
		uintptr(unsafe.Pointer(&info)),
		unsafe.Sizeof(info),
	)
	if ok == 0 {
		// Fall back to kill-on-close only if host policy blocks memory/process job limits.
		var fallback jobObjectExtendedLimitInfo
		fallback.BasicLimitInformation.LimitFlags = jobObjectLimitKillOnJobClose
		ok2, _, _ := procSetInformationJobObject.Call(
			h,
			uintptr(jobObjectExtendedLimitInformation),
			uintptr(unsafe.Pointer(&fallback)),
			unsafe.Sizeof(fallback),
		)
		if ok2 == 0 {
			closeWinHandle(h)
			return 0
		}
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
		if err == nil && d.Type()&os.ModeSymlink == 0 {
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
