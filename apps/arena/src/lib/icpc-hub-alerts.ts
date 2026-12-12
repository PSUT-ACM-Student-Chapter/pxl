// Lightweight browser verdict alerts, Web Audio chime, OS Notification API,
// and balloon-color confetti celebration for Arena's ICPC Contest Hub.

export type HubSubmission = {
  id: string;
  problemId: string;
  problemLetter: string;
  language: string;
  verdict: string;
  maxRunTimeMs: number | null;
  contestTime: string;
  time: string;
};

export type HubClarification = {
  id: string;
  fromJudge: boolean;
  isBroadcast: boolean;
  problemLetter: string | null;
  text: string;
  time?: string;
  contestTime: string;
  replyToId?: string | null;
};

export type HubToastEvent = {
  id: string;
  kind: "ac" | "wrong" | "clar";
  title: string;
  body: string;
  balloonColor?: string;
  isFirstAc?: boolean;
};

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
let sharedHubAudioCtx: AudioContext | null = null;
let latestHubChimeSeq = 0;
let activeHubTitleFlashCleanup: (() => void) | null = null;

/** Converts a validated #RGB/#RGBA/#RRGGBB/#RRGGBBAA hex color to an rgba() string for wide browser support. */
export function hubHexToRgba(hex: string, alpha: number, fallback = "#22C55E"): string {
  const valid = HEX_COLOR_RE.test(hex) ? hex.slice(1) : fallback.slice(1);
  const full =
    valid.length === 3 || valid.length === 4
      ? valid
          .slice(0, 3)
          .split("")
          .map((c) => c + c)
          .join("")
      : valid.slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function isHubPendingVerdict(verdict: string | null | undefined): boolean {
  if (!verdict) return true;
  const v = verdict.toUpperCase();
  return v === "PENDING" || v === "QUEUED" || v === "RUNNING" || v === "AWAITING_REVIEW";
}

export function detectHubVerdictTransitions(
  knownVerdicts: ReadonlyMap<string, string>,
  knownSolvedLetters: ReadonlySet<string>,
  nextSubs: readonly HubSubmission[],
  balloonByLetter: ReadonlyMap<string, string>,
): HubToastEvent[] {
  const newlySolved = new Set<string>();
  const events: HubToastEvent[] = [];

  for (const s of nextSubs) {
    if (isHubPendingVerdict(s.verdict)) continue;
    const prevVerdict = knownVerdicts.get(s.id);
    if (prevVerdict && prevVerdict.toUpperCase() === s.verdict.toUpperCase()) continue;

    const isAc = s.verdict.toUpperCase() === "AC";
    const isFirstAc = isAc && !knownSolvedLetters.has(s.problemLetter) && !newlySolved.has(s.problemLetter);
    if (isAc) newlySolved.add(s.problemLetter);

    const rt = s.maxRunTimeMs !== null ? ` (${s.maxRunTimeMs}ms)` : "";
    events.push({
      id: `sub:${s.id}:${s.verdict}`,
      kind: isAc ? "ac" : "wrong",
      title: isFirstAc
        ? `🎉 Problem ${s.problemLetter} — ACCEPTED!`
        : isAc
          ? `✅ Problem ${s.problemLetter} — Accepted`
          : `Problem ${s.problemLetter} — ${s.verdict}`,
      body: isFirstAc
        ? `Solved${rt}! Balloon is on the way.`
        : isAc
          ? `Accepted${rt}`
          : `Verdict: ${s.verdict}${rt} · ${s.contestTime}`,
      balloonColor: balloonByLetter.get(s.problemLetter),
      isFirstAc,
    });
  }
  return events;
}

/** Pure diff: detects newly arrived judge broadcasts or direct judge replies. */
export function detectHubJudgeClarifications(
  prevIds: ReadonlySet<string>,
  nextClars: readonly HubClarification[],
): HubToastEvent[] {
  const events: HubToastEvent[] = [];
  for (const c of nextClars) {
    if (prevIds.has(c.id)) continue;
    if (!c.fromJudge && !c.isBroadcast) continue;
    events.push({
      id: `clar:${c.id}`,
      kind: "clar",
      title: c.isBroadcast
        ? `📢 Judge Broadcast${c.problemLetter ? ` (Problem ${c.problemLetter})` : ""}`
        : `💬 Judge Reply${c.problemLetter ? ` (Problem ${c.problemLetter})` : ""}`,
      body: c.text.length > 140 ? `${c.text.slice(0, 140)}…` : c.text,
    });
  }
  return events;
}

/**
 * Merges incoming toast alerts while preserving sticky judge clarifications ahead of
 * auto-dismissing verdict toasts when capping to `max`. Returns retained list + evicted IDs.
 */
export function mergeHubToasts(
  prev: readonly HubToastEvent[],
  incoming: readonly HubToastEvent[],
  max = 5,
): { next: HubToastEvent[]; evictedIds: string[] } {
  const incomingIds = new Set(incoming.map((e) => e.id));
  const combined = [...incoming, ...prev.filter((t) => !incomingIds.has(t.id))];
  if (combined.length <= max) return { next: combined, evictedIds: [] };

  const sticky = combined.filter((t) => t.kind === "clar");
  const timed = combined.filter((t) => t.kind !== "clar");
  const kept = [...sticky, ...timed].slice(0, max);
  const keptIds = new Set(kept.map((t) => t.id));
  const evictedIds = combined.filter((t) => !keptIds.has(t.id)).map((t) => t.id);
  return { next: kept, evictedIds };
}

/** Picks the highest-priority event from a poll batch for screen flash, tab title, and audio chime. */
export function pickPrimaryHubAlert(events: readonly HubToastEvent[]): HubToastEvent | null {
  if (events.length === 0) return null;
  return (
    events.find((e) => e.isFirstAc) ??
    events.find((e) => e.kind === "clar") ??
    events.find((e) => e.kind === "ac") ??
    events[0]
  );
}

/** Auto-dismiss duration in ms, or null for sticky alerts (judge broadcasts/replies stay until dismissed). */
export function hubToastDurationMs(ev: Pick<HubToastEvent, "kind" | "isFirstAc">): number | null {
  if (ev.kind === "clar") return null;
  if (ev.kind === "ac") return ev.isFirstAc ? 12_000 : 9_000;
  return 10_000;
}

/** Formats a concise browser tab title string for silent-PC tab-flashing alerts. */
export function formatHubAlertTabTitle(ev: Pick<HubToastEvent, "kind" | "title">): string {
  const raw = ev.kind === "wrong" ? `✖ ${ev.title}` : ev.title;
  return raw.length > 48 ? `${raw.slice(0, 47)}…` : raw;
}

export function playHubChime(kind: "ac" | "wrong" | "clar" | "test", opts?: { isFirstAc?: boolean }): void {
  if (typeof window === "undefined") return;
  try {
    if (!sharedHubAudioCtx || sharedHubAudioCtx.state === "closed") {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      sharedHubAudioCtx = new AudioCtx();
    }
    const ctx = sharedHubAudioCtx;
    const seq = ++latestHubChimeSeq;
    const requestedAt = Date.now();

    const schedule = () => {
      if (ctx.state !== "running") return;
      if (seq !== latestHubChimeSeq || Date.now() - requestedAt > 1_500) return;
      const now = ctx.currentTime;
      const tone = (
        freq: number,
        startOffset: number,
        dur: number,
        vol = 0.16,
        type: OscillatorType = kind === "wrong" ? "triangle" : "sine",
      ) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(vol, now + startOffset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + dur + 0.025);
      };

      if (kind === "test") {
        tone(659.25, 0, 0.12, 0.12);
      } else if (kind === "ac") {
        if (opts?.isFirstAc) {
          tone(523.25, 0, 0.14, 0.18);
          tone(659.25, 0.1, 0.14, 0.18);
          tone(783.99, 0.2, 0.16, 0.18);
          tone(1046.5, 0.31, 0.34, 0.2);
          tone(523.25, 0.31, 0.34, 0.08);
        } else {
          tone(523.25, 0, 0.13, 0.15);
          tone(659.25, 0.09, 0.13, 0.15);
          tone(783.99, 0.18, 0.24, 0.16);
        }
      } else if (kind === "clar") {
        tone(783.99, 0, 0.11, 0.15);
        tone(987.77, 0.1, 0.15, 0.16);
        tone(783.99, 0.28, 0.11, 0.14);
        tone(987.77, 0.38, 0.22, 0.16);
      } else {
        tone(329.63, 0, 0.14, 0.14, "triangle");
        tone(261.63, 0.13, 0.24, 0.14, "triangle");
      }
    };

    if (ctx.state === "suspended") {
      void ctx.resume().then(schedule).catch(() => {});
    } else {
      schedule();
    }
  } catch {
    // ignore
  }
}

/**
 * Non-blocking full-viewport edge glow flash so teams on silent PCs immediately
 * notice verdicts and judge broadcasts in their peripheral vision. Returns cleanup fn.
 */
export function triggerHubVisualFlash(kind: "ac" | "wrong" | "clar", accentColor?: string): () => void {
  if (typeof window === "undefined" || typeof document === "undefined" || !document.body) return () => {};

  const color =
    kind === "ac"
      ? accentColor && HEX_COLOR_RE.test(accentColor)
        ? accentColor
        : "#22C55E"
      : kind === "clar"
        ? "#F59E0B"
        : "#EF4444";

  const glow = hubHexToRgba(color, 0.45);
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const isDouble = kind === "ac" || kind === "clar";
  const durationMs = reduced ? 900 : isDouble ? 1550 : 1050;

  const overlay = document.createElement("div");
  overlay.setAttribute("aria-hidden", "true");
  overlay.className = reduced ? "" : isDouble ? "icpc-edge-flash-double" : "icpc-edge-flash";
  overlay.style.cssText =
    `position:fixed;inset:0;pointer-events:none;z-index:9998;` +
    `box-shadow:inset 0 0 0 ${reduced ? "4px" : "6px"} ${color},inset 0 0 ${reduced ? "18px" : "46px"} ${glow};`;
  document.body.appendChild(overlay);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(timer);
    overlay.remove();
  };
  const timer = setTimeout(cleanup, durationMs);
  return cleanup;
}

/**
 * Alternates document.title with an alert banner so teams on another tab/window
 * notice verdicts and judge messages even without sound. Returns cleanup fn.
 */
export function flashHubDocumentTitle(alertText: string): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};

  activeHubTitleFlashCleanup?.();

  const originalTitle = document.title;
  const away = document.hidden || !document.hasFocus();
  const maxMs = away ? 25_000 : 5_400;

  let showingAlert = true;
  let cleaned = false;
  document.title = alertText;

  const onReturn = () => {
    if (!document.hidden) cleanup();
  };

  const intervalId = setInterval(() => {
    if (cleaned) return;
    showingAlert = !showingAlert;
    document.title = showingAlert ? alertText : originalTitle;
  }, 900);

  const timeoutId = setTimeout(() => cleanup(), maxMs);

  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    if (activeHubTitleFlashCleanup === cleanup) activeHubTitleFlashCleanup = null;
    clearInterval(intervalId);
    clearTimeout(timeoutId);
    if (away) {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    }
    if (document.title === alertText) {
      document.title = originalTitle;
    }
  }

  activeHubTitleFlashCleanup = cleanup;
  if (away) {
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
  }

  return cleanup;
}

export function sendHubNotification(title: string, body: string, tag?: string): void {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;
  if (!document.hidden && document.hasFocus()) return;
  try {
    new Notification(title, { body, tag });
  } catch {
    // ignore
  }
}

export function launchHubConfetti(primaryColor = "#22C55E"): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return () => {};

  const primary = HEX_COLOR_RE.test(primaryColor) ? primaryColor : "#22C55E";
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:9999;";
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  document.body.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    canvas.remove();
    return () => {};
  }

  const colors = [primary, "#FACC15", "#FFFFFF", "#38BDF8", "#4ADE80"];
  const particles = Array.from({ length: 72 }, () => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.4;
    const speed = 7 + Math.random() * 10;
    return {
      x: canvas.width * (0.25 + Math.random() * 0.5),
      y: canvas.height * 0.22,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 2,
      size: 6 + Math.random() * 6,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.25,
      color: colors[Math.floor(Math.random() * colors.length)],
    };
  });

  const startedAt = performance.now();
  const durationMs = 2100;
  let rafId = 0;
  let stopped = false;

  function cleanup() {
    stopped = true;
    if (rafId) cancelAnimationFrame(rafId);
    canvas.remove();
  }

  function tick(now: number) {
    if (stopped) return;
    const elapsed = now - startedAt;
    if (elapsed >= durationMs || !ctx) {
      cleanup();
      return;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const fade = elapsed > 1400 ? Math.max(0, 1 - (elapsed - 1400) / 700) : 1;
    ctx.globalAlpha = fade;
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.28;
      p.rot += p.vrot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
      ctx.restore();
    }
    rafId = requestAnimationFrame(tick);
  }
  rafId = requestAnimationFrame(tick);
  return cleanup;
}

export function formatHubCountdown(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * Fires a persistent (`requireInteraction: true`) OS notification for judges/runners when
 * the console tab is backgrounded or unfocused, avoiding duplicates when the user is already
 * looking at the in-page alert banner.
 */
export function sendStaffOsNotification(title: string, body: string, tag: string): void {
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;
  if (typeof document !== "undefined" && !document.hidden && document.hasFocus()) return;
  try {
    const n = new Notification(title, { body, tag, requireInteraction: true });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore
      }
      n.close();
    };
  } catch {
    // ignore OS notification errors
  }
}

