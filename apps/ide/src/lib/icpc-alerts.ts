// Pure verdict/clarification diffing + lightweight browser notification,
// Web Audio chime, and balloon-color confetti celebration helpers for PXL IDE.

import type { IcpcClarificationItem, IcpcSubmissionInfo } from "./icpc-cockpit";

export type VerdictToastEvent = {
  id: string;
  kind: "ac" | "wrong" | "clar";
  title: string;
  body: string;
  balloonColor?: string;
  isFirstAc?: boolean;
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
let sharedAudioCtx: AudioContext | null = null;

export function isPendingVerdict(verdict: string | null | undefined): boolean {
  if (!verdict) return true;
  const v = verdict.toUpperCase();
  return v === "PENDING" || v === "QUEUED" || v === "RUNNING";
}

/**
 * Pure diff against monotonic maps so transient empty polls never wipe baselines
 * and >50-submission contests never misreport First AC.
 */
export function detectVerdictTransitions(
  knownVerdicts: ReadonlyMap<string, string>,
  knownSolvedLetters: ReadonlySet<string>,
  nextSubs: readonly IcpcSubmissionInfo[],
  balloonByLetter: ReadonlyMap<string, string>,
): VerdictToastEvent[] {
  const newlySolved = new Set<string>();
  const events: VerdictToastEvent[] = [];

  for (const s of nextSubs) {
    if (isPendingVerdict(s.verdict)) continue;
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
export function detectNewJudgeClarifications(
  prevIds: ReadonlySet<string>,
  nextClars: readonly IcpcClarificationItem[],
): VerdictToastEvent[] {
  const events: VerdictToastEvent[] = [];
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

/** Synthesizes a subtle Web Audio chime using a single shared AudioContext. */
export function playVerdictChime(kind: "ac" | "wrong" | "clar"): void {
  if (typeof window === "undefined") return;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      sharedAudioCtx = new AudioCtx();
    }
    const ctx = sharedAudioCtx;
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, dur: number, vol = 0.08) => {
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
      playTone(523.25, 0, 0.14); // C5
      playTone(659.25, 0.1, 0.14); // E5
      playTone(783.99, 0.2, 0.26); // G5
    } else if (kind === "clar") {
      playTone(698.46, 0, 0.12, 0.07);
      playTone(880.0, 0.14, 0.18, 0.07);
    } else {
      playTone(311.13, 0, 0.2, 0.06);
    }
  } catch {
    // Autoplay blocked or AudioContext unavailable
  }
}

/** Sends a native browser OS notification when the tab is hidden or unfocused. */
export function sendBrowserNotification(title: string, body: string, tag?: string): void {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;
  if (!document.hidden && document.hasFocus()) return;
  try {
    new Notification(title, { body, tag });
  } catch {
    // Ignore environments where Notification constructor is restricted
  }
}

/** Lightweight zero-dep canvas confetti burst tinted with the problem's balloon color. Returns cleanup fn. */
export function launchBalloonConfetti(primaryColor = "#22C55E"): () => void {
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
