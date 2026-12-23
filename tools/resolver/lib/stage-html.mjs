// Self-contained, 100% offline, broadcast-grade ICPC Resolver Stage HTML generator.
// Zero external fonts, CDNs, or network dependencies — works on any auditorium laptop
// either served by `pxl-resolver.mjs` or opened directly via `--bundle stage.html`.

function safeEmbedJson(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeHexColor(color) {
  const s = String(color ?? "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s : "#0085ca";
}

export function renderStageHtml(payload) {
  const sanitizedPayload = {
    ...payload,
    problems: Array.isArray(payload?.problems)
      ? payload.problems.map((p) => ({
          ...p,
          balloonColor: sanitizeHexColor(p?.balloonColor),
        }))
      : [],
  };
  const embedded = safeEmbedJson(sanitizedPayload);
  const title = escapeHtml(sanitizedPayload?.contest?.title ?? "PXL ICPC Resolver");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title} — PXL ICPC Resolver</title>
<style>
  :root {
    --bg: #080b14;
    --panel: #101627;
    --panel-hi: #18213a;
    --border: #2a375c;
    --ink: #eef2ff;
    --muted: #9aa7c9;
    --acm: #0085ca;
    --acm-btn: #006ea8;
    --acm-btn-hover: #007ec0;
    --acm-bright: #5cc8ff;
    --ac: #10b981;
    --ac-bg: rgba(16, 185, 129, 0.2);
    --fts: #059669;
    --fts-bg: rgba(5, 150, 105, 0.38);
    --pending: #f59e0b;
    --pending-bg: rgba(245, 158, 11, 0.24);
    --wa: #ef4444;
    --wa-bg: rgba(239, 68, 68, 0.2);
    --gold: #facc15;
    --silver: #cbd5e1;
    --bronze: #f97316;
    --header-h: 66px;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: radial-gradient(circle at 20% 0%, #101a33 0%, var(--bg) 55%);
    color: var(--ink);
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    min-height: 100vh;
  }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  header {
    position: sticky;
    top: 0;
    z-index: 30;
    background: rgba(8, 11, 20, 0.94);
    backdrop-filter: blur(8px);
    border-bottom: 2px solid var(--border);
    padding: 12px 20px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .badge-pxl {
    background: var(--acm-btn);
    color: #fff;
    font-weight: 800;
    font-size: 12px;
    letter-spacing: 0.12em;
    padding: 5px 9px;
    border: 2px solid var(--acm-bright);
  }
  h1 { margin: 0; font-size: clamp(16px, 2.2vw, 24px); letter-spacing: 0.02em; }
  .meta { color: var(--muted); font-size: 12px; }
  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  button {
    appearance: none;
    background: var(--panel);
    color: var(--ink);
    border: 2px solid var(--border);
    padding: 7px 12px;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.04em;
    cursor: pointer;
    border-radius: 4px;
    transition: background 120ms ease, border-color 120ms ease, transform 80ms ease;
  }
  button:hover:not(:disabled) { background: var(--panel-hi); border-color: var(--acm-bright); }
  button:focus-visible { outline: 3px solid var(--pending); outline-offset: 2px; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.primary { background: var(--acm-btn); border-color: var(--acm-bright); color: #fff; }
  button.primary:hover:not(:disabled) { background: var(--acm-btn-hover); }
  button.active { background: var(--pending); border-color: #fde68a; color: #090d16; }
  button.danger { background: #b91c1c; border-color: #fca5a5; color: #fff; }
  button.danger:hover:not(:disabled) { background: #dc2626; }

  .banner {
    margin: 12px 20px 0;
    padding: 10px 16px;
    border: 2px solid var(--border);
    background: var(--panel);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 14px;
    font-weight: 700;
    min-height: 44px;
    border-radius: 6px;
  }
  .banner.ac { border-color: var(--ac); background: rgba(16, 185, 129, 0.14); color: #a7f3d0; }
  .banner.wa { border-color: var(--wa); background: rgba(239, 68, 68, 0.14); color: #fecaca; }
  .banner.hi { border-color: var(--pending); background: rgba(245, 158, 11, 0.14); color: #fde68a; }
  .banner.done { border-color: var(--gold); background: rgba(250, 204, 21, 0.14); color: #fef08a; }
  .confirm-bar {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  main { padding: 14px 20px 90px; }
  .board-wrap {
    padding-bottom: 4px;
  }
  .board-inner {
    min-width: max-content;
  }
  .board-head, .row {
    display: grid;
    align-items: center;
    gap: 6px;
    padding: 8px 12px;
  }
  .board-head {
    position: sticky;
    top: var(--header-h, 66px);
    z-index: 20;
    background: rgba(16, 22, 39, 0.96);
    border: 2px solid var(--border);
    border-radius: 6px 6px 0 0;
    font-size: 12px;
    font-weight: 800;
    color: var(--muted);
    text-transform: uppercase;
  }
  .prob-head {
    text-align: center;
    padding: 4px 2px;
    border-bottom: 4px solid var(--pcolor, var(--acm));
    color: var(--ink);
  }
  .rows {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 6px;
  }
  .row {
    background: var(--panel);
    border: 2px solid rgba(42, 55, 92, 0.7);
    border-radius: 6px;
    will-change: transform;
    transition: background 180ms ease, border-color 180ms ease, box-shadow 180ms ease;
  }
  .row.active-row {
    background: #1b2847;
    border-color: var(--pending);
    box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.35), 0 8px 28px rgba(0, 0, 0, 0.55);
  }
  .row.finalized { border-color: rgba(92, 200, 255, 0.4); }
  .row.medal-gold { border-color: var(--gold); background: linear-gradient(90deg, rgba(250, 204, 21, 0.18), var(--panel) 45%); }
  .row.medal-silver { border-color: var(--silver); background: linear-gradient(90deg, rgba(203, 213, 225, 0.16), var(--panel) 45%); }
  .row.medal-bronze { border-color: var(--bronze); background: linear-gradient(90deg, rgba(249, 115, 22, 0.16), var(--panel) 45%); }

  .rank {
    font-size: 18px;
    font-weight: 900;
    text-align: center;
    color: var(--ink);
  }
  .medal-tag {
    display: inline-block;
    font-size: 10px;
    font-weight: 900;
    padding: 2px 5px;
    border-radius: 3px;
    margin-top: 2px;
    text-transform: uppercase;
  }
  .medal-tag.gold { background: var(--gold); color: #111; }
  .medal-tag.silver { background: var(--silver); color: #111; }
  .medal-tag.bronze { background: var(--bronze); color: #111; }

  .team-cell {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .team-avatar {
    width: 34px;
    height: 34px;
    border-radius: 4px;
    object-fit: cover;
    border: 1px solid var(--border);
    flex-shrink: 0;
  }
  .team-name {
    font-size: 16px;
    font-weight: 800;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .team-aff {
    font-size: 11px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .score {
    text-align: center;
    font-weight: 900;
    font-size: 18px;
  }
  .penalty {
    text-align: center;
    font-size: 13px;
    color: var(--muted);
  }
  .pcell {
    text-align: center;
    border-radius: 4px;
    padding: 5px 2px;
    min-height: 40px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    border: 1px solid rgba(255, 255, 255, 0.08);
    font-size: 12px;
    font-weight: 800;
    line-height: 1.15;
  }
  .pcell.empty { color: rgba(154, 167, 201, 0.25); background: rgba(255, 255, 255, 0.02); }
  .pcell.ac { background: var(--ac-bg); border-color: var(--ac); color: #a7f3d0; }
  .pcell.fts { background: var(--fts-bg); border-color: #34d399; color: #ecfdf5; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.2); }
  .pcell.pending { background: var(--pending-bg); border-color: var(--pending); color: #fde68a; }
  .pcell.wa { background: var(--wa-bg); border-color: var(--wa); color: #fecaca; }
  .pcell.highlighting {
    background: var(--pending);
    border-color: #fff;
    color: #090d16;
    animation: pulse 0.55s ease-in-out infinite alternate;
  }
  .pcell .sub { font-size: 10px; font-weight: 600; opacity: 0.85; }
  @keyframes pulse {
    from { transform: scale(1); box-shadow: 0 0 0 0 rgba(250, 204, 21, 0.55); }
    to { transform: scale(1.06); box-shadow: 0 0 16px 3px rgba(250, 204, 21, 0.7); }
  }

  .hud {
    position: fixed;
    bottom: 14px;
    right: 18px;
    z-index: 40;
    background: rgba(8, 11, 20, 0.92);
    border: 1px solid var(--border);
    padding: 8px 12px;
    border-radius: 6px;
    font-size: 11px;
    color: var(--muted);
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .hud kbd {
    background: var(--panel-hi);
    border: 1px solid var(--border);
    padding: 1px 5px;
    border-radius: 3px;
    color: var(--ink);
    font-weight: 700;
  }
  .hidden { display: none !important; }

  .overlay {
    position: fixed;
    inset: 0;
    z-index: 50;
    background: rgba(5, 8, 16, 0.92);
    backdrop-filter: blur(10px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
  }
  .overlay-card {
    max-width: 960px;
    width: 100%;
    max-height: 88vh;
    overflow-y: auto;
    background: var(--panel);
    border: 2px solid var(--gold);
    border-radius: 10px;
    padding: 24px;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.7);
  }
  .awards-warn {
    margin-top: 12px;
    padding: 8px 12px;
    border: 1px solid var(--pending);
    background: rgba(245, 158, 11, 0.14);
    color: #fde68a;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 700;
  }
  .awards-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px;
    margin-top: 16px;
  }
  .award-box {
    background: var(--bg);
    border: 2px solid var(--border);
    border-radius: 6px;
    padding: 12px 14px;
  }
  .award-box.gold { border-color: var(--gold); }
  .award-box.silver { border-color: var(--silver); }
  .award-box.bronze { border-color: var(--bronze); }
  .award-title { font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: var(--acm-bright); }
  .award-teams { margin: 6px 0 0; padding: 0; list-style: none; font-size: 15px; font-weight: 700; }
  .award-teams li { padding: 2px 0; }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
    }
  }
</style>
</head>
<body>
<header id="topbar">
  <div class="brand">
    <span class="badge-pxl mono">PXL RESOLVER</span>
    <div>
      <h1 id="contest-title">${title}</h1>
      <div class="meta mono" id="contest-meta"></div>
    </div>
  </div>
  <div class="controls">
    <button type="button" id="btn-next" class="primary" title="Space / Right Arrow">NEXT STEP ▶</button>
    <button type="button" id="btn-undo" title="Left Arrow / Backspace">◀ UNDO</button>
    <button type="button" id="btn-auto" aria-pressed="false" title="A">AUTO-PLAY</button>
    <button type="button" id="btn-speed" class="mono" title="1 / 2 / 3">PACE: NORMAL</button>
    <button type="button" id="btn-awards" title="C">🏆 AWARDS</button>
    <button type="button" id="btn-sound" aria-pressed="true" title="M">🔊 SOUND: ON</button>
    <button type="button" id="btn-all" title="S">REVEAL ALL</button>
    <button type="button" id="btn-reset" title="R">RESET</button>
    <button type="button" id="btn-fs" title="F">⛶ FULLSCREEN</button>
  </div>
</header>

<div id="status-banner" class="banner mono" role="status" aria-live="polite">
  <span id="banner-text">Frozen standings loaded. Press Space or NEXT STEP to begin resolving from bottom to top.</span>
  <div id="confirm-bar" class="confirm-bar hidden">
    <span id="confirm-label"></span>
    <button type="button" id="btn-confirm-yes" class="danger">CONFIRM</button>
    <button type="button" id="btn-confirm-no">CANCEL</button>
  </div>
  <span id="banner-progress"></span>
</div>

<main>
  <div class="board-wrap">
    <div class="board-inner">
      <div id="board-head" class="board-head mono"></div>
      <div id="rows" class="rows"></div>
    </div>
  </div>
</main>

<div id="hud" class="hud mono">
  <span><kbd>Space</kbd>/<kbd>→</kbd> Step</span>
  <span><kbd>←</kbd> Undo</span>
  <span><kbd>A</kbd> Auto</span>
  <span><kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> Pace</span>
  <span><kbd>C</kbd> Awards</span>
  <span><kbd>M</kbd> Sound</span>
  <span><kbd>S</kbd> Reveal All</span>
  <span><kbd>R</kbd> Reset</span>
  <span><kbd>F</kbd> Fullscreen</span>
  <span><kbd>H</kbd> Hide HUD</span>
</div>

<div id="awards-overlay" class="overlay hidden" role="dialog" aria-modal="true" aria-label="Contest Awards">
  <div class="overlay-card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
      <div>
        <div class="mono" style="font-size:12px;color:var(--gold);font-weight:800;">OFFICIAL CLOSING CEREMONY</div>
        <h2 style="margin:4px 0 0;font-size:24px;">🏆 Awards &amp; Medal Podium</h2>
      </div>
      <button type="button" id="btn-close-awards">CLOSE (Esc)</button>
    </div>
    <div id="awards-warn" class="awards-warn mono hidden">Note: standings are not fully resolved yet — previewing final official awards.</div>
    <div id="awards-grid" class="awards-grid"></div>
  </div>
</div>

<script id="resolver-data" type="application/json">${embedded}</script>
<script>
(() => {
  const DATA = JSON.parse(document.getElementById("resolver-data").textContent);
  const PROBLEMS = DATA.problems || [];
  const AWARDS = DATA.awards || [];
  const MEDALS = DATA.medals || { gold: 1, silver: 2, bronze: 3 };
  const HAS_MEDIA = Boolean(DATA.hasMedia);
  const PENALTY_MIN = DATA.contest.penaltyMin ?? 20;

  const finalByTeam = new Map(DATA.finalRows.map((r) => [r.teamId, r]));
  const teamNameById = new Map(DATA.finalRows.map((r) => [r.teamId, r.teamName]));

  function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function sanitizeHexColor(c) {
    const s = String(c ?? "").trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s : "#0085ca";
  }

  function escapeText(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function cloneRows(rows) {
    return rows.map((r) => ({ ...r, problems: r.problems.map((p) => ({ ...p })) }));
  }

  function sortRows(rows) {
    return [...rows].sort((a, b) => {
      if (b.solved !== a.solved) return b.solved - a.solved;
      if (a.penalty !== b.penalty) return a.penalty - b.penalty;
      if (a.maxAcMin !== b.maxAcMin) return a.maxAcMin - b.maxAcMin;
      return a.teamName.localeCompare(b.teamName) || a.teamId.localeCompare(b.teamId);
    });
  }

  function assignRanks(rows) {
    let officialSeen = 0;
    let rank = 0;
    let prevOfficial = null;
    return rows.map((row) => {
      if (row.category && row.category !== "official") {
        return { ...row, rank: 0 };
      }
      officialSeen += 1;
      if (
        !prevOfficial ||
        row.solved !== prevOfficial.solved ||
        row.penalty !== prevOfficial.penalty ||
        row.maxAcMin !== prevOfficial.maxAcMin
      ) {
        rank = officialSeen;
      }
      prevOfficial = row;
      return { ...row, rank };
    });
  }

  function makeInitial() {
    return {
      rows: cloneRows(DATA.frozenRows),
      highlighted: null,
      lastEvent: null,
      done: DATA.frozenRows.length === 0,
      stepCount: 0,
    };
  }

  let state = makeInitial();
  const undoStack = [];
  let autoTimer = null;
  let speedIdx = 1;
  const SPEEDS = [
    { label: "SLOW", ms: 1500 },
    { label: "NORMAL", ms: 850 },
    { label: "FAST", ms: 550 },
  ];
  let soundOn = true;
  let audioCtx = null;
  let pendingConfirm = null;
  let lastFocusedEl = null;

  function beep(kind) {
    if (!soundOn) return;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return;
    try {
      if (!audioCtx || audioCtx.state === "closed") audioCtx = new Ctor();
      if (audioCtx.state === "suspended") audioCtx.resume();
      const t = audioCtx.currentTime;
      const play = (freq, off, dur, type, vol) => {
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t + off);
        g.gain.setValueAtTime(0.0001, t + off);
        g.gain.exponentialRampToValueAtTime(vol, t + off + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + off + dur);
        osc.connect(g);
        g.connect(audioCtx.destination);
        osc.start(t + off);
        osc.stop(t + off + dur + 0.02);
      };
      if (kind === "tick") play(520, 0, 0.08, "triangle", 0.07);
      else if (kind === "wa") { play(210, 0, 0.14, "sawtooth", 0.05); play(165, 0.08, 0.18, "sawtooth", 0.04); }
      else if (kind === "ac") { play(523.25, 0, 0.14, "triangle", 0.09); play(659.25, 0.07, 0.16, "triangle", 0.09); play(783.99, 0.14, 0.24, "triangle", 0.1); }
      else if (kind === "fts") { play(587.33, 0, 0.14, "triangle", 0.1); play(739.99, 0.08, 0.14, "triangle", 0.1); play(880, 0.16, 0.16, "triangle", 0.11); play(1174.66, 0.24, 0.34, "triangle", 0.12); }
      else if (kind === "done") { play(523.25, 0, 0.16, "triangle", 0.1); play(659.25, 0.1, 0.16, "triangle", 0.1); play(783.99, 0.2, 0.16, "triangle", 0.11); play(1046.5, 0.32, 0.45, "triangle", 0.13); }
    } catch {}
  }

  function stepOnce(s) {
    if (s.done) return s;
    const rows = cloneRows(s.rows);

    if (s.highlighted) {
      const { teamId, problemId } = s.highlighted;
      const row = rows.find((r) => r.teamId === teamId);
      const cell = row?.problems.find((p) => p.problemId === problemId);
      const fRow = finalByTeam.get(teamId);
      const fCell = fRow?.problems.find((p) => p.problemId === problemId);
      if (row && cell && fCell) {
        const oldRank = row.rank;
        cell.pending = 0;
        if (fCell.solved) {
          cell.solved = true;
          cell.attempts = fCell.attempts;
          cell.time = fCell.time;
          cell.firstToSolve = fCell.firstToSolve;
          cell.revealState = "revealed_ac";
          row.solved += 1;
          row.penalty += (fCell.time || 0) + fCell.attempts * PENALTY_MIN;
          if ((fCell.time || 0) > row.maxAcMin) row.maxAcMin = fCell.time || 0;
          const nextRows = assignRanks(sortRows(rows));
          const updated = nextRows.find((r) => r.teamId === teamId);
          return {
            rows: nextRows,
            highlighted: null,
            done: false,
            stepCount: s.stepCount + 1,
            lastEvent: {
              kind: "reveal_ac",
              teamId,
              teamName: row.teamName,
              letter: cell.letter,
              firstToSolve: cell.firstToSolve,
              oldRank,
              newRank: updated ? updated.rank : oldRank,
            },
          };
        }
        cell.solved = false;
        cell.attempts = fCell.attempts;
        cell.time = null;
        cell.revealState = "revealed_wa";
        return {
          rows,
          highlighted: null,
          done: false,
          stepCount: s.stepCount + 1,
          lastEvent: { kind: "reveal_wa", teamId, teamName: row.teamName, letter: cell.letter, oldRank, newRank: oldRank },
        };
      }
    }

    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      if (row.finalized) continue;
      const pCell = row.problems.find((p) => p.pending > 0);
      if (pCell) {
        pCell.revealState = "highlighting";
        return {
          rows,
          highlighted: { teamId: row.teamId, problemId: pCell.problemId },
          done: false,
          stepCount: s.stepCount + 1,
          lastEvent: { kind: "highlight", teamId: row.teamId, teamName: row.teamName, letter: pCell.letter, rank: row.rank },
        };
      }
      row.finalized = true;
      const remaining = rows.some((r) => !r.finalized);
      return {
        rows,
        highlighted: null,
        done: !remaining,
        stepCount: s.stepCount + 1,
        lastEvent: { kind: "finalize", teamId: row.teamId, teamName: row.teamName, rank: row.rank, solved: row.solved, penalty: row.penalty },
      };
    }
    return { ...s, done: true };
  }

  function medalFor(row) {
    if (!row.finalized || row.solved <= 0 || row.rank <= 0) return null;
    if (MEDALS.gold > 0 && row.rank <= MEDALS.gold) return "gold";
    if (MEDALS.silver > 0 && row.rank <= MEDALS.gold + MEDALS.silver) return "silver";
    if (MEDALS.bronze > 0 && row.rank <= MEDALS.gold + MEDALS.silver + MEDALS.bronze) return "bronze";
    return null;
  }

  const gridTemplate =
    PROBLEMS.length > 0
      ? \`64px minmax(200px, 1.8fr) 56px 68px repeat(\${PROBLEMS.length}, minmax(56px, 1fr))\`
      : "64px minmax(200px, 1.8fr) 56px 68px";

  const topbarEl = document.getElementById("topbar");
  const headEl = document.getElementById("board-head");
  const rowsEl = document.getElementById("rows");
  const bannerEl = document.getElementById("status-banner");
  const bannerText = document.getElementById("banner-text");
  const bannerProg = document.getElementById("banner-progress");
  const confirmBar = document.getElementById("confirm-bar");
  const confirmLabel = document.getElementById("confirm-label");
  const metaEl = document.getElementById("contest-meta");

  function syncHeaderHeight() {
    document.documentElement.style.setProperty("--header-h", \`\${topbarEl.offsetHeight}px\`);
  }
  syncHeaderHeight();
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(syncHeaderHeight).observe(topbarEl);
  } else {
    window.addEventListener("resize", syncHeaderHeight);
  }

  metaEl.textContent = \`\${DATA.finalRows.length} teams · \${PROBLEMS.length} problems · \${DATA.contest.durationMin}m (\${DATA.contest.freezeMinutes}m freeze)\`;

  headEl.style.gridTemplateColumns = gridTemplate;
  headEl.innerHTML =
    \`<div style="text-align:center">#</div><div>Team</div><div style="text-align:center">Slv</div><div style="text-align:center">Pen</div>\` +
    PROBLEMS.map((p) => \`<div class="prob-head" style="--pcolor:\${sanitizeHexColor(p.balloonColor)}" title="\${escapeText(p.title)}">\${escapeText(p.letter)}</div>\`).join("");

  const rowNodes = new Map();

  function buildRowElement(row) {
    const el = document.createElement("div");
    el.className = "row";
    el.style.gridTemplateColumns = gridTemplate;

    const rankEl = document.createElement("div");
    rankEl.className = "rank mono";

    const teamCell = document.createElement("div");
    teamCell.className = "team-cell";
    if (HAS_MEDIA) {
      const img = document.createElement("img");
      img.className = "team-avatar";
      img.src = \`/media/teams/\${encodeURIComponent(row.teamId)}\`;
      img.alt = "";
      img.onerror = () => { img.style.display = "none"; };
      teamCell.appendChild(img);
    }
    const teamText = document.createElement("div");
    teamText.style.minWidth = "0";
    const nameEl = document.createElement("div");
    nameEl.className = "team-name";
    nameEl.textContent = row.teamName;
    teamText.appendChild(nameEl);
    if (row.affiliation) {
      const affEl = document.createElement("div");
      affEl.className = "team-aff";
      affEl.textContent = row.affiliation;
      teamText.appendChild(affEl);
    }
    teamCell.appendChild(teamText);

    const scoreEl = document.createElement("div");
    scoreEl.className = "score mono";

    const penEl = document.createElement("div");
    penEl.className = "penalty mono";

    el.appendChild(rankEl);
    el.appendChild(teamCell);
    el.appendChild(scoreEl);
    el.appendChild(penEl);

    const cellEls = PROBLEMS.map(() => {
      const cell = document.createElement("div");
      cell.className = "pcell empty mono";
      el.appendChild(cell);
      return cell;
    });

    el._refs = { rankEl, scoreEl, penEl, cellEls, lastRankHtml: "", lastCellKeys: [] };
    return el;
  }

  function renderCellContent(c) {
    if (c.revealState === "highlighting") {
      return { cls: "pcell highlighting mono", html: \`?\${c.pending > 1 ? c.pending : ""}<span class="sub">JUDGING</span>\` };
    }
    if (c.pending > 0) {
      return { cls: "pcell pending mono", html: \`?\${c.pending}<span class="sub">\${c.attempts > 0 ? "-" + c.attempts : "frozen"}</span>\` };
    }
    if (c.solved) {
      const tries = c.attempts > 0 ? "+" + c.attempts : "+";
      return { cls: \`pcell \${c.firstToSolve ? "fts" : "ac"} mono\`, html: \`\${tries}<span class="sub">\${c.time ?? 0}m</span>\` };
    }
    if (c.attempts > 0) {
      return { cls: "pcell wa mono", html: \`-\${c.attempts}<span class="sub">WA</span>\` };
    }
    return { cls: "pcell empty mono", html: "·" };
  }

  function clearPendingConfirm() {
    pendingConfirm = null;
    confirmBar.classList.add("hidden");
    bannerText.classList.remove("hidden");
  }

  function requestConfirm(kind, message) {
    stopAuto();
    pendingConfirm = kind;
    confirmLabel.textContent = message;
    bannerText.classList.add("hidden");
    confirmBar.classList.remove("hidden");
    document.getElementById("btn-confirm-no").focus();
  }

  function render(animate = true, justFinished = false) {
    const shouldAnimate = animate && !prefersReducedMotion();

    // 1. Capture FLIP First rects (read-only pass)
    const firstRects = new Map();
    if (shouldAnimate) {
      for (const [tid, el] of rowNodes.entries()) {
        firstRects.set(tid, el.getBoundingClientRect().top);
      }
    }

    const activeTeamId = state.highlighted?.teamId ?? state.lastEvent?.teamId ?? null;
    const frag = document.createDocumentFragment();

    // 2. Update row content without recreating avatars
    for (const row of state.rows) {
      let el = rowNodes.get(row.teamId);
      if (!el) {
        el = buildRowElement(row);
        rowNodes.set(row.teamId, el);
      }
      const medal = medalFor(row);
      el.className =
        "row" +
        (row.teamId === activeTeamId && !state.done ? " active-row" : "") +
        (row.finalized ? " finalized" : "") +
        (medal ? " medal-" + medal : "");

      const refs = el._refs;
      const rankLabel = row.rank > 0 ? String(row.rank) : "—";
      const rankHtml = \`\${rankLabel}\${medal ? \`<div><span class="medal-tag \${medal}">\${medal}</span></div>\` : ""}\`;
      if (refs.lastRankHtml !== rankHtml) {
        refs.rankEl.innerHTML = rankHtml;
        refs.lastRankHtml = rankHtml;
      }
      refs.scoreEl.textContent = String(row.solved);
      refs.penEl.textContent = String(row.penalty);

      for (let i = 0; i < row.problems.length && i < refs.cellEls.length; i++) {
        const rendered = renderCellContent(row.problems[i]);
        const key = rendered.cls + "|" + rendered.html;
        if (refs.lastCellKeys[i] !== key) {
          refs.cellEls[i].className = rendered.cls;
          refs.cellEls[i].innerHTML = rendered.html;
          refs.lastCellKeys[i] = key;
        }
      }

      // Reset any in-flight FLIP transform before measuring target layout rects
      el.ontransitionend = null;
      el.style.transition = shouldAnimate && firstRects.size > 0 ? "none" : "";
      el.style.transform = "";

      frag.appendChild(el);
    }

    rowsEl.replaceChildren(frag);

    // 3. Apply batched FLIP Invert + Play (zero per-row reflow thrashing)
    if (shouldAnimate && firstRects.size > 0) {
      const moved = [];
      for (const [tid, el] of rowNodes.entries()) {
        const oldTop = firstRects.get(tid);
        if (oldTop === undefined) continue;
        const newTop = el.getBoundingClientRect().top;
        const dy = oldTop - newTop;
        if (Math.abs(dy) > 1) moved.push({ el, dy });
        else el.style.transition = "";
      }
      if (moved.length > 0) {
        for (const { el, dy } of moved) {
          el.style.transform = \`translateY(\${dy}px)\`;
        }
        void rowsEl.offsetHeight;
        for (const { el } of moved) {
          el.style.transition = "transform 420ms cubic-bezier(0.22, 1, 0.36, 1)";
          el.style.transform = "translateY(0)";
          el.ontransitionend = (e) => {
            if (e.propertyName !== "transform") return;
            el.ontransitionend = null;
            el.style.transition = "";
            el.style.transform = "";
          };
        }
      }
    }

    // Auto-scroll active team into view, or scroll to top when complete
    const scrollBehavior = prefersReducedMotion() ? "auto" : "smooth";
    if (justFinished && state.done) {
      window.scrollTo({ top: 0, behavior: scrollBehavior });
    } else if (activeTeamId && !state.done) {
      const target = rowNodes.get(activeTeamId);
      if (target) target.scrollIntoView({ behavior: scrollBehavior, block: "center" });
    }

    // Status banner
    const finalizedCount = state.rows.filter((r) => r.finalized).length;
    const pendingTotal = state.rows.reduce((acc, r) => acc + r.problems.filter((p) => p.pending > 0).length, 0);
    bannerProg.textContent = \`Finalized \${finalizedCount}/\${state.rows.length} · Pending \${pendingTotal}\`;

    const ev = state.lastEvent;
    bannerEl.className = "banner mono";
    if (state.done) {
      bannerEl.classList.add("done");
      const top = state.rows.find((r) => r.rank === 1) ?? state.rows[0];
      bannerText.textContent = top
        ? \`🏆 RESOLVER COMPLETE — Champion: \${top.teamName} (\${top.solved} solved, \${top.penalty} penalty)! Press C for Awards.\`
        : "🏆 RESOLVER COMPLETE!";
    } else if (!ev) {
      bannerText.textContent = "Frozen standings loaded. Press Space or NEXT STEP to begin resolving bottom-to-top.";
    } else if (ev.kind === "highlight") {
      bannerEl.classList.add("hi");
      const rk = ev.rank > 0 ? \`Rank #\${ev.rank}\` : "Unofficial";
      bannerText.textContent = \`▶ \${rk} \${ev.teamName} — Checking Problem \${ev.letter}…\`;
    } else if (ev.kind === "reveal_ac") {
      bannerEl.classList.add("ac");
      const jump = ev.oldRank > 0 && ev.newRank > 0 && ev.oldRank > ev.newRank ? \` · CLIMBED #\${ev.oldRank} → #\${ev.newRank}!\` : "";
      bannerText.textContent = \`✓ \${ev.firstToSolve ? "★ FIRST TO SOLVE! " : ""}\${ev.teamName} SOLVED Problem \${ev.letter}\${jump}\`;
    } else if (ev.kind === "reveal_wa") {
      bannerEl.classList.add("wa");
      bannerText.textContent = \`✗ \${ev.teamName} — Problem \${ev.letter} rejected.\`;
    } else if (ev.kind === "finalize") {
      const rk = ev.rank > 0 ? \`Rank #\${ev.rank}\` : "Unofficial";
      bannerText.textContent = \`✓ Finalized \${rk}: \${ev.teamName} (\${ev.solved} solved, \${ev.penalty} pen)\`;
    }

    document.getElementById("btn-next").disabled = state.done;
    document.getElementById("btn-undo").disabled = undoStack.length === 0;
    document.getElementById("btn-auto").disabled = state.done;
    document.getElementById("btn-all").disabled = state.done;
    document.getElementById("btn-reset").disabled = state.stepCount === 0;
  }

  function advanceStep() {
    if (state.done) {
      stopAuto();
      return;
    }
    const wasDone = state.done;
    undoStack.push(state);
    if (undoStack.length > 500) undoStack.shift();
    state = stepOnce(state);
    const ev = state.lastEvent;
    if (state.done) { beep("done"); stopAuto(); }
    else if (ev?.kind === "highlight") beep("tick");
    else if (ev?.kind === "reveal_ac") beep(ev.firstToSolve ? "fts" : "ac");
    else if (ev?.kind === "reveal_wa") beep("wa");
    render(true, !wasDone && state.done);
  }

  function doStep() {
    clearPendingConfirm();
    if (autoTimer) stopAuto();
    advanceStep();
  }

  function doUndo() {
    clearPendingConfirm();
    if (undoStack.length === 0) return;
    stopAuto();
    state = undoStack.pop();
    render(true);
  }

  function stopAuto() {
    if (autoTimer) {
      clearInterval(autoTimer);
      autoTimer = null;
    }
    const b = document.getElementById("btn-auto");
    b.classList.remove("active");
    b.setAttribute("aria-pressed", "false");
    b.textContent = "AUTO-PLAY";
  }

  function startAutoInterval() {
    if (autoTimer) clearInterval(autoTimer);
    autoTimer = setInterval(() => {
      if (state.done) stopAuto();
      else advanceStep();
    }, SPEEDS[speedIdx].ms);
  }

  function toggleAuto() {
    clearPendingConfirm();
    if (autoTimer) { stopAuto(); return; }
    if (state.done) return;
    const b = document.getElementById("btn-auto");
    b.classList.add("active");
    b.setAttribute("aria-pressed", "true");
    b.textContent = "PAUSE AUTO";
    advanceStep();
    if (!state.done) startAutoInterval();
  }

  function setSpeed(idx) {
    speedIdx = idx % SPEEDS.length;
    document.getElementById("btn-speed").textContent = \`PACE: \${SPEEDS[speedIdx].label}\`;
    if (autoTimer) startAutoInterval();
  }

  function doRevealAll() {
    clearPendingConfirm();
    if (state.done) return;
    stopAuto();
    undoStack.push(state);
    const top = DATA.finalRows.find((r) => r.rank === 1) ?? DATA.finalRows[0];
    state = {
      rows: cloneRows(DATA.finalRows).map((r) => ({
        ...r,
        finalized: true,
        problems: r.problems.map((p) => ({
          ...p,
          pending: 0,
          revealState: p.revealState === "pending" ? "normal" : p.revealState,
        })),
      })),
      highlighted: null,
      done: true,
      stepCount: state.stepCount + 1,
      lastEvent: { kind: "finalize", teamId: top?.teamId ?? "", teamName: top?.teamName ?? "", rank: top?.rank ?? 1 },
    };
    beep("done");
    render(true, true);
  }

  function doReset() {
    clearPendingConfirm();
    if (state.stepCount === 0) return;
    stopAuto();
    undoStack.length = 0;
    state = makeInitial();
    render(false);
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  function renderAwards() {
    const warn = document.getElementById("awards-warn");
    warn.classList.toggle("hidden", state.done);
    const grid = document.getElementById("awards-grid");
    grid.innerHTML = AWARDS.map((a) => {
      const cls = a.id.includes("gold") || a.id === "winner" ? "gold" : a.id.includes("silver") ? "silver" : a.id.includes("bronze") ? "bronze" : "";
      const names = (a.team_ids || []).map((tid) => \`<li>\${escapeText(teamNameById.get(tid) || tid)}</li>\`).join("");
      return \`<div class="award-box \${cls}"><div class="award-title mono">\${escapeText(a.citation)}</div><ul class="award-teams">\${names}</ul></div>\`;
    }).join("") || "<p>No awards computed.</p>";
  }

  function toggleAwards(force) {
    const ov = document.getElementById("awards-overlay");
    const open = force !== undefined ? force : ov.classList.contains("hidden");
    if (open) {
      lastFocusedEl = document.activeElement;
      renderAwards();
      ov.classList.remove("hidden");
      document.getElementById("btn-close-awards").focus();
    } else if (!ov.classList.contains("hidden")) {
      ov.classList.add("hidden");
      if (lastFocusedEl && typeof lastFocusedEl.focus === "function") lastFocusedEl.focus();
      lastFocusedEl = null;
    }
  }

  document.getElementById("btn-next").addEventListener("click", doStep);
  document.getElementById("btn-undo").addEventListener("click", doUndo);
  document.getElementById("btn-auto").addEventListener("click", toggleAuto);
  document.getElementById("btn-speed").addEventListener("click", () => setSpeed(speedIdx + 1));
  document.getElementById("btn-awards").addEventListener("click", () => toggleAwards());
  document.getElementById("btn-close-awards").addEventListener("click", () => toggleAwards(false));
  document.getElementById("awards-overlay").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) toggleAwards(false);
  });
  document.getElementById("btn-sound").addEventListener("click", (e) => {
    soundOn = !soundOn;
    e.currentTarget.setAttribute("aria-pressed", String(soundOn));
    e.currentTarget.textContent = soundOn ? "🔊 SOUND: ON" : "🔇 SOUND: OFF";
  });
  document.getElementById("btn-all").addEventListener("click", () => {
    if (state.done) return;
    requestConfirm("reveal_all", "Reveal all remaining frozen submissions immediately?");
  });
  document.getElementById("btn-reset").addEventListener("click", () => {
    if (state.stepCount === 0) return;
    requestConfirm("reset", "Reset resolver back to frozen standings?");
  });
  document.getElementById("btn-confirm-yes").addEventListener("click", () => {
    if (pendingConfirm === "reveal_all") doRevealAll();
    else if (pendingConfirm === "reset") doReset();
  });
  document.getElementById("btn-confirm-no").addEventListener("click", clearPendingConfirm);
  document.getElementById("btn-fs").addEventListener("click", () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  });
  document.addEventListener("fullscreenchange", () => {
    document.getElementById("btn-fs").textContent = document.fullscreenElement ? "⛶ EXIT FULLSCREEN" : "⛶ FULLSCREEN";
  });

  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;

    if (e.key === "Escape") {
      if (pendingConfirm) clearPendingConfirm();
      toggleAwards(false);
      return;
    }
    if (!document.getElementById("awards-overlay").classList.contains("hidden")) {
      if (e.key.toLowerCase() === "c") toggleAwards(false);
      return;
    }

    const onInteractive = Boolean(t && t.closest && t.closest("button, a, select, [role='button']"));
    if ((e.code === "Space" || e.key === "Enter") && onInteractive) return;

    if (e.code === "Space" || e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); doStep(); }
    else if (e.key === "ArrowLeft" || e.key === "Backspace") { e.preventDefault(); doUndo(); }
    else if (e.key.toLowerCase() === "a") toggleAuto();
    else if (e.key === "1") setSpeed(0);
    else if (e.key === "2") setSpeed(1);
    else if (e.key === "3") setSpeed(2);
    else if (e.key.toLowerCase() === "c") toggleAwards();
    else if (e.key.toLowerCase() === "m") document.getElementById("btn-sound").click();
    else if (e.key.toLowerCase() === "f") document.getElementById("btn-fs").click();
    else if (e.key.toLowerCase() === "h" || e.key === "?") document.getElementById("hud").classList.toggle("hidden");
    else if (e.key.toLowerCase() === "r") document.getElementById("btn-reset").click();
    else if (e.key.toLowerCase() === "s") document.getElementById("btn-all").click();
  });

  render(false);
})();
</script>
</body>
</html>`;
}
