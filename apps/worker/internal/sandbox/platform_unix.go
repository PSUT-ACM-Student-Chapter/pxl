//go:build !windows

package sandbox

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"syscall"
)

type toolchainBins struct {
	gpp    string
	javac  string
	java   string
	python string
}

func resolveToolchain() toolchainBins {
	tools := toolchainBins{
		gpp:    "g++",
		javac:  "javac",
		java:   "java",
		python: "python3",
	}
	if p, err := exec.LookPath("g++"); err == nil {
		tools.gpp = p
	}
	if p, err := exec.LookPath("javac"); err == nil {
		tools.javac = p
	}
	if p, err := exec.LookPath("java"); err == nil {
		tools.java = p
	}
	if p, err := exec.LookPath("python3"); err == nil {
		tools.python = p
	} else if p, err := exec.LookPath("python"); err == nil {
		tools.python = p
	}
	return tools
}

func cppBinaryName() string {
	return "main"
}

func applyToolchainEnv(_ *exec.Cmd, _ toolchainBins) {}

func prepareCmdForGroupKill(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

// runWithProcessGroupKill starts cmd in its own process group and kills the entire group (-pid)
// on context cancellation/timeout so forked child processes never leak in process_dev mode.
func runWithProcessGroupKill(ctx context.Context, cmd *exec.Cmd) error {
	if err := cmd.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() {
		done <- cmd.Wait()
	}()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		if cmd.Process != nil {
			_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		}
		return <-done
	}
}

func copyRegularNoFollow(src, dst string, mode os.FileMode) error {
	fd, err := syscall.Open(src, syscall.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return err
	}
	in := os.NewFile(uintptr(fd), src)
	defer in.Close()
	info, err := in.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("refusing to copy non-regular file %s", src)
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
	if err != nil {
		return err
	}
	defer out.Close()
	if _, err := io.Copy(out, in); err != nil {
		return err
	}
	return os.Chmod(dst, mode)
}

func removeAllWritable(path string) error {
	return os.RemoveAll(path)
}
