package runner

import (
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/client"
)

func TestSanitizeResultRequestEnforcesArenaZodBounds(t *testing.T) {
	runs := make([]client.RunCaseResult, 300)
	for i := range runs {
		runs[i] = client.RunCaseResult{
			Ordinal:        i + 1,
			Name:           strings.Repeat("n", 120),
			Verdict:        "WA",
			CheckerMessage: strings.Repeat("🔥", 100), // 400 UTF-8 bytes
		}
	}
	ideRuns := make([]client.IdeRunItem, 25)
	for i := range ideRuns {
		ideRuns[i] = client.IdeRunItem{
			Stdout: strings.Repeat("s", 70_000),
			Stderr: strings.Repeat("t", 20_000),
		}
	}
	req := client.ResultRequest{
		JobID:         "job-1",
		AttemptEpoch:  1,
		Verdict:       "WA",
		ToolchainHash: strings.Repeat("h", 100),
		CompileOutput: strings.Repeat("o", 25_000),
		InternalError: strings.Repeat("e", 600),
		Runs:          runs,
		IdeResult: &client.IdeJobResult{
			Error:         strings.Repeat("x", 700),
			CompileOutput: strings.Repeat("y", 25_000),
			Runs:          ideRuns,
		},
		PreviewResult: &client.PreviewResult{
			NewVerdict:     "WA",
			CheckerMessage: strings.Repeat("p", 500),
		},
	}

	sanitizeResultRequest(&req)

	if len(req.ToolchainHash) != 64 {
		t.Fatalf("expected ToolchainHash <= 64, got %d", len(req.ToolchainHash))
	}
	if len(req.CompileOutput) != 20_000 {
		t.Fatalf("expected CompileOutput <= 20000, got %d", len(req.CompileOutput))
	}
	if len(req.InternalError) != 480 {
		t.Fatalf("expected InternalError <= 480, got %d", len(req.InternalError))
	}
	if len(req.Runs) != 256 {
		t.Fatalf("expected Runs <= 256, got %d", len(req.Runs))
	}
	if len(req.Runs[0].Name) != 64 {
		t.Fatalf("expected Run.Name <= 64, got %d", len(req.Runs[0].Name))
	}
	if len(req.Runs[0].CheckerMessage) > 300 || !utf8.ValidString(req.Runs[0].CheckerMessage) {
		t.Fatalf("expected valid UTF-8 Run.CheckerMessage <= 300, got len=%d valid=%v", len(req.Runs[0].CheckerMessage), utf8.ValidString(req.Runs[0].CheckerMessage))
	}
	if len(req.IdeResult.Error) != 500 {
		t.Fatalf("expected IdeResult.Error <= 500, got %d", len(req.IdeResult.Error))
	}
	if len(req.IdeResult.Runs) != 20 {
		t.Fatalf("expected IdeResult.Runs <= 20, got %d", len(req.IdeResult.Runs))
	}
	if len(req.IdeResult.Runs[0].Stdout) != 65_536 || len(req.IdeResult.Runs[0].Stderr) != 16_384 {
		t.Fatalf("expected IdeResult stdout<=65536 and stderr<=16384, got %d / %d", len(req.IdeResult.Runs[0].Stdout), len(req.IdeResult.Runs[0].Stderr))
	}
	if len(req.PreviewResult.CheckerMessage) != 300 {
		t.Fatalf("expected PreviewResult.CheckerMessage <= 300, got %d", len(req.PreviewResult.CheckerMessage))
	}
}
