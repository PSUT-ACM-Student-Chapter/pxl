package localui

import (
	"fmt"
	"runtime"
	"sort"
	"sync"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/client"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/doctor"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/runner"
)

const maxRecentEvents = 30

// SlotActivity describes one active job running on a worker slot.
type SlotActivity struct {
	JobID        string `json:"jobId"`
	Kind         string `json:"kind"`
	ProblemLabel string `json:"problemLabel"`
	Stage        string `json:"stage"`
	StartedAtIso string `json:"startedAtIso"`
}

// ActivityLogEntry is one recent verdict, prewarm, or system event shown in the Local UI log.
type ActivityLogEntry struct {
	TimeIso    string `json:"timeIso"`
	Level      string `json:"level"` // "ok" | "warn" | "err" | "info"
	Summary    string `json:"summary"`
	Detail     string `json:"detail,omitempty"`
	DurationMs int64  `json:"durationMs,omitempty"`
}

// WarmthSnapshot tracks real-time problem/checker/PCH/CAS warmth for both Local UI and Arena telemetry.
type WarmthSnapshot struct {
	WarmProblems  int    `json:"warmProblems"`
	TotalProblems int    `json:"totalProblems"`
	CheckersReady int    `json:"checkersReady"`
	CheckersTotal int    `json:"checkersTotal"`
	PCHReady      bool   `json:"pchReady"`
	CASUsedBytes  int64  `json:"casUsedBytes"`
	CASMaxBytes   int64  `json:"casMaxBytes"`
	PrewarmState  string `json:"prewarmState"` // "idle" | "warming" | "ready"
	LastPrewarmAt string `json:"lastPrewarmAt,omitempty"`
}

// StatusSnapshot is the JSON payload returned by GET /api/status (never contains secrets).
type StatusSnapshot struct {
	Version       string             `json:"version"`
	OS            string             `json:"os"`
	Arch          string             `json:"arch"`
	CPUs          int                `json:"cpus"`
	EnvFile       string             `json:"envFile"`
	State         string             `json:"state"` // unconfigured | connecting | online | reconnecting | draining | paused | quarantined | revoked | error
	LocalPaused   bool               `json:"localPaused"`
	WorkerID      string             `json:"workerId,omitempty"`
	ActiveArena   string             `json:"activeArena,omitempty"`
	Arenas        []string           `json:"arenas"`
	PingMs        int64              `json:"pingMs"`
	CPUScaleMilli int                `json:"cpuScaleMilli"`
	IsolationMode string             `json:"isolationMode,omitempty"`
	ToolchainHash string             `json:"toolchainHash,omitempty"`
	LastError     string             `json:"lastError,omitempty"`
	TotalSlots    int                `json:"totalSlots"`
	BusySlots     int                `json:"busySlots"`
	ActiveJobs    []SlotActivity     `json:"activeJobs"`
	JobsCompleted int64              `json:"jobsCompleted"`
	Warmth        WarmthSnapshot     `json:"warmth"`
	Doctor        *doctor.Report     `json:"doctor,omitempty"`
	RecentEvents   []ActivityLogEntry `json:"recentEvents"`
	Config         WorkerConfig       `json:"config"`
	ReadOnlyConfig bool               `json:"readOnlyConfig"`
}

// RuntimeState holds thread-safe live worker telemetry shared between the worker loop and Local Web UI.
type RuntimeState struct {
	mu            sync.RWMutex
	version       string
	envFile       string
	state         string
	localPaused   bool
	workerID      string
	activeArena   string
	arenas        []string
	pingMs        int64
	cpuScaleMilli int
	isolationMode string
	toolchainHash string
	lastError     string
	totalSlots    int
	activeJobs    map[string]SlotActivity
	jobsCompleted int64
	warmth        WarmthSnapshot
	doc           *doctor.Report
	events        []ActivityLogEntry
	cfg           WorkerConfig
}

func NewRuntimeState(version, envFile string, cfg WorkerConfig) *RuntimeState {
	cfg.HasToken = cfg.Token != ""
	initialState := "unconfigured"
	if cfg.HasToken {
		initialState = "connecting"
	}
	return &RuntimeState{
		version:    version,
		envFile:    envFile,
		state:      initialState,
		totalSlots: max(1, cfg.Slots),
		activeJobs: make(map[string]SlotActivity),
		warmth:     WarmthSnapshot{PrewarmState: "idle"},
		cfg:        cfg,
	}
}

func (s *RuntimeState) SetConfig(cfg WorkerConfig) {
	cfg.HasToken = cfg.Token != ""
	s.mu.Lock()
	s.cfg = cfg
	s.totalSlots = max(1, cfg.Slots)
	if !cfg.HasToken {
		s.state = "unconfigured"
	}
	s.mu.Unlock()
}

func (s *RuntimeState) ConfigCopy() WorkerConfig {
	s.mu.RLock()
	c := s.cfg
	s.mu.RUnlock()
	c.HasToken = c.Token != ""
	return c
}

func (s *RuntimeState) SetConnection(state, workerID, activeArena string, arenas []string, pingMs int64, cpuScaleMilli int, isoMode, toolchainHash, lastErr string) {
	s.mu.Lock()
	if state != "" {
		s.state = state
	}
	if workerID != "" {
		s.workerID = workerID
	}
	if activeArena != "" {
		s.activeArena = activeArena
	}
	if len(arenas) > 0 {
		s.arenas = append([]string(nil), arenas...)
	}
	if pingMs >= 0 {
		s.pingMs = pingMs
	}
	if cpuScaleMilli > 0 {
		s.cpuScaleMilli = cpuScaleMilli
	}
	if isoMode != "" {
		s.isolationMode = isoMode
	}
	if toolchainHash != "" {
		s.toolchainHash = toolchainHash
	}
	s.lastError = lastErr
	s.mu.Unlock()
}

func (s *RuntimeState) SetState(state, lastErr string) {
	s.mu.Lock()
	s.state = state
	s.lastError = lastErr
	s.mu.Unlock()
}

func (s *RuntimeState) SetPing(activeArena string, pingMs int64) {
	s.mu.Lock()
	if activeArena != "" {
		s.activeArena = activeArena
	}
	if pingMs >= 0 {
		s.pingMs = pingMs
	}
	s.mu.Unlock()
}

func (s *RuntimeState) SetLocalPaused(paused bool) {
	s.mu.Lock()
	s.localPaused = paused
	s.mu.Unlock()
}

func (s *RuntimeState) IsLocalPaused() bool {
	s.mu.RLock()
	p := s.localPaused
	s.mu.RUnlock()
	return p
}

func (s *RuntimeState) SetDoctor(rep *doctor.Report) {
	s.mu.Lock()
	s.doc = rep
	s.mu.Unlock()
}

func (s *RuntimeState) SetWarmth(w WarmthSnapshot) {
	s.mu.Lock()
	s.warmth = w
	s.mu.Unlock()
}

func (s *RuntimeState) WarmthTelemetry() *client.WarmthTelemetry {
	s.mu.RLock()
	w := s.warmth
	s.mu.RUnlock()
	return &client.WarmthTelemetry{
		WarmProblemCount: w.WarmProblems,
		TotalProblems:    w.TotalProblems,
		CheckersReady:    w.CheckersReady,
		CheckersTotal:    w.CheckersTotal,
		PCHReady:         w.PCHReady,
		CASUsedMb:        int(w.CASUsedBytes / (1024 * 1024)),
		CASMaxMb:         int(w.CASMaxBytes / (1024 * 1024)),
		PrewarmState:     w.PrewarmState,
	}
}

func (s *RuntimeState) AddEvent(level, summary, detail string, durationMs int64) {
	entry := ActivityLogEntry{
		TimeIso:    time.Now().UTC().Format(time.RFC3339),
		Level:      level,
		Summary:    summary,
		Detail:     detail,
		DurationMs: durationMs,
	}
	s.mu.Lock()
	s.events = append([]ActivityLogEntry{entry}, s.events...)
	if len(s.events) > maxRecentEvents {
		s.events = s.events[:maxRecentEvents]
	}
	s.mu.Unlock()
}

func (s *RuntimeState) HandleRunnerEvent(ev runner.ActivityEvent) {
	s.mu.Lock()
	switch ev.Phase {
	case "start":
		s.activeJobs[ev.JobID] = SlotActivity{
			JobID:        ev.JobID,
			Kind:         ev.Kind,
			ProblemLabel: ev.ProblemLabel,
			Stage:        ev.Stage,
			StartedAtIso: time.Now().UTC().Format(time.RFC3339),
		}
	case "stage":
		if cur, ok := s.activeJobs[ev.JobID]; ok {
			cur.Stage = ev.Stage
			s.activeJobs[ev.JobID] = cur
		}
	case "finish":
		delete(s.activeJobs, ev.JobID)
		s.jobsCompleted++
		level := "ok"
		if ev.Error != "" || ev.Verdict == "JUDGE_ERROR" || ev.Verdict == "IE" {
			level = "err"
		} else if ev.Verdict != "AC" && ev.Verdict != "OK" {
			level = "info"
		}
		summary := fmt.Sprintf("%s -> %s", ev.ProblemLabel, ev.Verdict)
		if ev.Verdict == "" {
			summary = ev.ProblemLabel + " finished"
		}
		entry := ActivityLogEntry{
			TimeIso:    time.Now().UTC().Format(time.RFC3339),
			Level:      level,
			Summary:    summary,
			Detail:     ev.Error,
			DurationMs: ev.DurationMs,
		}
		s.events = append([]ActivityLogEntry{entry}, s.events...)
		if len(s.events) > maxRecentEvents {
			s.events = s.events[:maxRecentEvents]
		}
	}
	s.mu.Unlock()
}

func (s *RuntimeState) Snapshot() StatusSnapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()

	jobs := make([]SlotActivity, 0, len(s.activeJobs))
	for _, j := range s.activeJobs {
		jobs = append(jobs, j)
	}
	sort.Slice(jobs, func(i, j int) bool {
		return jobs[i].StartedAtIso < jobs[j].StartedAtIso
	})

	eventsCopy := make([]ActivityLogEntry, len(s.events))
	copy(eventsCopy, s.events)

	arenasCopy := make([]string, len(s.arenas))
	copy(arenasCopy, s.arenas)

	safeCfg := s.cfg
	safeCfg.Token = "" // Defense-in-depth: never leak token into JSON snapshots.
	safeCfg.HasToken = s.cfg.Token != ""

	return StatusSnapshot{
		Version:       s.version,
		OS:            runtime.GOOS,
		Arch:          runtime.GOARCH,
		CPUs:          runtime.NumCPU(),
		EnvFile:       s.envFile,
		State:         s.state,
		LocalPaused:   s.localPaused,
		WorkerID:      s.workerID,
		ActiveArena:   s.activeArena,
		Arenas:        arenasCopy,
		PingMs:        s.pingMs,
		CPUScaleMilli: s.cpuScaleMilli,
		IsolationMode: s.isolationMode,
		ToolchainHash: s.toolchainHash,
		LastError:     s.lastError,
		TotalSlots:    s.totalSlots,
		BusySlots:     len(jobs),
		ActiveJobs:    jobs,
		JobsCompleted: s.jobsCompleted,
		Warmth:        s.warmth,
		Doctor:        s.doc,
		RecentEvents:  eventsCopy,
		Config:        safeCfg,
	}
}
