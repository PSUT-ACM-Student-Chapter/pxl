package doctor

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/toolchain"
)

// CheckResult is one structured diagnostic line emitted by `pxl-worker doctor`.
type CheckResult struct {
	Name   string `json:"name"`
	Status string `json:"status"` // "ok" | "warn" | "fail"
	Detail string `json:"detail"`
}

// Report aggregates host readiness checks for zero-Docker bare-metal / WSL2 workers.
type Report struct {
	OS     string        `json:"os"`
	Arch   string        `json:"arch"`
	CPUs   int           `json:"cpus"`
	Ready  bool          `json:"ready"`
	Checks []CheckResult `json:"checks"`
}

// Run inspects cgroups v2, ioi/isolate, compilers, fast-lane caches, and CAS directory writability.
func Run(casDir string) Report {
	rep := Report{
		OS:    runtime.GOOS,
		Arch:  runtime.GOARCH,
		CPUs:  runtime.NumCPU(),
		Ready: true,
	}

	// 1. cgroups v2 check (Linux / WSL2)
	if runtime.GOOS == "linux" {
		if raw, err := os.ReadFile("/sys/fs/cgroup/cgroup.controllers"); err == nil {
			controllers := strings.Fields(string(raw))
			hasMem := contains(controllers, "memory")
			hasPids := contains(controllers, "pids")
			status := "ok"
			if !hasMem || !hasPids {
				status = "warn"
			}
			rep.Checks = append(rep.Checks, CheckResult{
				Name:   "cgroups-v2",
				Status: status,
				Detail: fmt.Sprintf("unified hierarchy active (controllers: %s)", strings.Join(controllers, ", ")),
			})
		} else {
			rep.Checks = append(rep.Checks, CheckResult{
				Name:   "cgroups-v2",
				Status: "warn",
				Detail: "cgroups v2 controllers file not readable (enable unified cgroup v2 for isolate --cg)",
			})
		}
	} else {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:   "cgroups-v2",
			Status: "warn",
			Detail: fmt.Sprintf("host OS is %s (native --isolation=process supported for proctored labs; use Linux/WSL2 or PXL Live USB for ioi/isolate)", runtime.GOOS),
		})
	}

	// 2. ioi/isolate check
	if isoPath, err := exec.LookPath("isolate"); err == nil {
		verOut, _ := exec.Command(isoPath, "--version").CombinedOutput()
		verLine := firstLine(string(verOut))
		info, statErr := os.Stat(isoPath)
		setuid := statErr == nil && (info.Mode()&os.ModeSetuid) != 0
		status := "ok"
		extra := "setuid root"
		if !setuid && !isEffectiveRoot() {
			status = "warn"
			extra = "not setuid root (run worker as root or chmod u+s isolate)"
		}
		rep.Checks = append(rep.Checks, CheckResult{
			Name:   "isolate",
			Status: status,
			Detail: fmt.Sprintf("%s (%s, %s)", isoPath, verLine, extra),
		})
	} else {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:   "isolate",
			Status: "warn",
			Detail: "not found in PATH (required for strict cgroups sandboxing; proctored labs/Windows/dev can use --isolation=process)",
		})
	}

	// 3. Compilers & runtimes (g++, javac/java, python3/python)
	checkTool := func(name string, required bool, args ...string) {
		p, ok := toolchain.Find(name)
		if !ok {
			st := "warn"
			if required {
				st = "fail"
				rep.Ready = false
			}
			rep.Checks = append(rep.Checks, CheckResult{
				Name:   name,
				Status: st,
				Detail: "not found in PATH (or PXL_TOOLCHAIN_DIR)",
			})
			return
		}
		cmd := exec.Command(p, args...)
		toolchain.ApplyEnv(cmd, p)
		out, _ := cmd.CombinedOutput()
		rep.Checks = append(rep.Checks, CheckResult{
			Name:   name,
			Status: "ok",
			Detail: fmt.Sprintf("%s (%s)", p, firstLine(string(out))),
		})
	}
	checkTool("g++", true, "--version")
	checkTool("python3", false, "--version")
	checkTool("javac", false, "-version")
	checkTool("java", false, "-version")

	// 4. Optional fast-lane caches (C++ PCH, Java CDS) — paths match internal/sandbox/sandbox.go
	pchDir := strings.TrimSpace(os.Getenv("PXL_CPP_PCH_DIR"))
	if pchDir == "" {
		pchDir = "/opt/pxl-pch"
	}
	foundPCH := ""
	if _, err := os.Stat(filepath.Join(pchDir, "bits", "stdc++.h.gch")); err == nil {
		foundPCH = pchDir
	} else if casDir != "" {
		if matches, _ := filepath.Glob(filepath.Join(casDir, "pch", "*", "bits", "stdc++.h.gch")); len(matches) > 0 {
			foundPCH = filepath.Dir(filepath.Dir(matches[0]))
		}
	}
	if foundPCH != "" {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:   "cpp-pch",
			Status: "ok",
			Detail: fmt.Sprintf("precompiled bits/stdc++.h.gch active (%s)", foundPCH),
		})
	} else {
		detail := fmt.Sprintf("optional C++ precompiled header not found in %s (worker will auto-build on first C++ compile)", pchDir)
		if casDir != "" {
			detail = fmt.Sprintf("optional C++ precompiled header not found in %s or %s/pch (worker will auto-build on first C++ compile)", pchDir, casDir)
		}
		rep.Checks = append(rep.Checks, CheckResult{
			Name:   "cpp-pch",
			Status: "warn",
			Detail: detail,
		})
	}

	cdsPath := strings.TrimSpace(os.Getenv("PXL_JAVA_CDS_ARCHIVE"))
	if cdsPath == "" {
		cdsPath = "/opt/pxl-jvm/pxl.jsa"
	}
	if _, err := os.Stat(cdsPath); err == nil {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:   "java-cds",
			Status: "ok",
			Detail: fmt.Sprintf("JVM Class Data Sharing archive active (%s)", cdsPath),
		})
	} else {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:   "java-cds",
			Status: "warn",
			Detail: fmt.Sprintf("optional JVM CDS archive not found at %s (set PXL_JAVA_CDS_ARCHIVE or use worker image)", cdsPath),
		})
	}

	// 5. CAS directory writability
	if casDir != "" {
		if err := os.MkdirAll(casDir, 0o700); err != nil {
			rep.Ready = false
			rep.Checks = append(rep.Checks, CheckResult{
				Name:   "cas-dir",
				Status: "fail",
				Detail: fmt.Sprintf("cannot create %s: %v", casDir, err),
			})
		} else {
			probe, pErr := os.CreateTemp(casDir, ".pxl-doctor-*")
			if pErr != nil {
				rep.Ready = false
				rep.Checks = append(rep.Checks, CheckResult{
					Name:   "cas-dir",
					Status: "fail",
					Detail: fmt.Sprintf("%s is not writable: %v", casDir, pErr),
				})
			} else {
				probePath := probe.Name()
				_ = probe.Close()
				_ = os.Remove(probePath)
				rep.Checks = append(rep.Checks, CheckResult{
					Name:   "cas-dir",
					Status: "ok",
					Detail: fmt.Sprintf("writable (%s)", casDir),
				})
			}
		}
	}

	return rep
}

func contains(list []string, target string) bool {
	for _, item := range list {
		if item == target {
			return true
		}
	}
	return false
}

func firstLine(s string) string {
	line := strings.TrimSpace(strings.SplitN(s, "\n", 2)[0])
	if line == "" {
		return "available"
	}
	return line
}
