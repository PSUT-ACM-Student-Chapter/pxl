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

export type HubToastEvent = {
  id: string;
  kind: "ac" | "wrong";
  title: string;
  body: string;
  balloonColor?: string;
  isFirstAc?: boolean;
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
let sharedHubAudioCtx: AudioContext | null = null;

export function isHubPendingVerdict(verdict: string | null | undefined): boolean {
  if (!verdict) return true;
  const v = verdict.toUpperCase();
  return v === "PENDING" || v === "QUEUED" || v === "RUNNING";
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

export function playHubChime(kind: "ac" | "wrong"): void {
  if (typeof window === "undefined") return;
  try {
    if (!sharedHubAudioCtx || sharedHubAudioCtx.state === "closed") {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      sharedHubAudioCtx = new AudioCtx();
    }
    const ctx = sharedHubAudioCtx;
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    const tone = (freq: number, startOffset: number, dur: number, vol = 0.08) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === "wrong" ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(vol, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + dur + 0.02);
    };
    if (kind === "ac") {
      tone(523.25, 0, 0.14);
      tone(659.25, 0.1, 0.14);
      tone(783.99, 0.2, 0.26);
    } else {
      tone(311.13, 0, 0.2, 0.06);
    }
  } catch {
    // ignore
  }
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
