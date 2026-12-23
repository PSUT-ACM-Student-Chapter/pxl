package doctor

import "testing"

func TestDoctorRunChecksCasDirAndHost(t *testing.T) {
	rep := Run(t.TempDir())
	if rep.OS == "" || rep.Arch == "" || rep.CPUs < 1 {
		t.Fatalf("invalid host metadata in report: %+v", rep)
	}
	foundCas := false
	foundCgroups := false
	for _, c := range rep.Checks {
		if c.Name == "cas-dir" {
			foundCas = true
			if c.Status != "ok" {
				t.Fatalf("expected writable temp cas-dir to pass, got %+v", c)
			}
		}
		if c.Name == "cgroups-v2" {
			foundCgroups = true
		}
	}
	if !foundCas || !foundCgroups {
		t.Fatalf("expected cas-dir and cgroups-v2 checks in report, got %+v", rep.Checks)
	}
}
