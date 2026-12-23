// Self-contained, 100% offline, broadcast-grade ICPC Resolver Stage HTML generator
// themed with PSUT ACM's PXL & Arena design system (retro-pixel borders, CRT ticker,
// ACM Blue + Navy + Phosphor Green + Amber palette, and live-mood PXL mascot SVG).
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

// PXL — PSUT ACM's 16x18 pixel-art retro computer mascot (exact paths from apps/arena/src/components/Pxl.tsx)
const PXL_BODY = [
  "..KKKKKKKKKKKK..",
  ".KBBBBBBBBBBBBK.",
  ".KBKKKKKKKKKKBK.",
  ".KBKSSSSSSSSKBK.",
  ".KBKSSSSSSSSKBK.",
  ".KBKSSSSSSSSKBK.",
  ".KBKSSSSSSSSKBK.",
  ".KBKSSSSSSSSKBK.",
  ".KBKSSSSSSSSKBK.",
  ".KBKKKKKKKKKKBK.",
  ".KBBBBBBBBBBBBK.",
  ".KBBBBBBBKKKBBK.",
  ".KBBBBBBBBBBBBK.",
  ".KDDDDDDDDDDDDK.",
  "..KKKKKKKKKKKK..",
  "....K......K....",
  "....K......K....",
  "...KK.....KK....",
];
const PXL_COLORS = { K: "#13162b", B: "#d9c9a0", D: "#a8956a", S: "#0f2a1a" };
const PXL_EYES_D = [[5, 4], [5, 5], [10, 4], [10, 5]].map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("");
const PXL_MOUTHS = {
  idle: [[7, 7], [8, 7], [7, 8], [8, 8]],
  happy: [[6, 7], [9, 7], [7, 8], [8, 8]],
  think: [[7, 8], [8, 8], [9, 8]],
  wow: [[7, 7], [8, 7], [6, 8], [9, 8], [7, 8], [8, 8]],
};

function buildPxlBodyPaths() {
  const byFill = new Map();
  PXL_BODY.forEach((row, y) => {
    [...row].forEach((c, x) => {
      const fill = PXL_COLORS[c];
      if (!fill) return;
      if (!byFill.has(fill)) byFill.set(fill, []);
      byFill.get(fill).push(`M${x} ${y}h1v1h-1z`);
    });
  });
  return [...byFill.entries()]
    .map(([fill, cmds]) => `<path d="${cmds.join("")}" fill="${fill}" />`)
    .join("");
}

function renderPxlSvg(idAttr, size, defaultMood = "idle") {
  const mouthPath = (PXL_MOUTHS[defaultMood] || PXL_MOUTHS.idle)
    .map(([x, y]) => `M${x} ${y}h1v1h-1z`)
    .join("");
  const height = Math.round((size * 18) / 16);
  return `<svg ${idAttr ? `id="${idAttr}"` : ""} viewBox="0 0 16 18" width="${size}" height="${height}" shape-rendering="crispEdges" role="img" aria-label="PXL, the PSUT ACM mascot" class="pxl-mascot">${buildPxlBodyPaths()}<path d="${PXL_EYES_D}" fill="#3ddc5f" /><path class="pxl-mouth" d="${mouthPath}" fill="#3ddc5f" /></svg>`;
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
<html lang="en" data-theme="stage">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 18'%3E%3Crect x='1' y='1' width='14' height='13' fill='%23d9c9a0' stroke='%2313162b' stroke-width='2'/%3E%3Crect x='3' y='3' width='10' height='7' fill='%230f2a1a'/%3E%3Crect x='5' y='4' width='2' height='2' fill='%233ddc5f'/%3E%3Crect x='9' y='4' width='2' height='2' fill='%233ddc5f'/%3E%3Crect x='6' y='8' width='4' height='1' fill='%233ddc5f'/%3E%3C/svg%3E" />
<title>${title} — PXL ICPC Resolver</title>
<style>
  /* PSUT ACM PXL & Arena Design System — Broadcast Stage Dark (default) */
  :root, [data-theme="stage"] {
    --acm: #0085ca;
    --acm-btn: #006ea8;
    --acm-btn-hover: #0085ca;
    --acm-bright: #5cc8ff;
    --navy: #0b1f4b;
    --ink: #eef4ff;
    --muted: #9eb4d6;
    --bg: #070e21;
    --bg-dot: rgba(0, 133, 202, 0.14);
    --topbar-bg: #0b1f4b;
    --panel: #0f1b38;
    --panel-hi: #16264d;
    --row-alt: #0c1730;
    --border: #2a467a;
    --border-strong: #5cc8ff;
    --shadow-color: #030712;
    --crt-bg: #0a1f14;
    --crt-ink: #3ddc5f;
    --phosphor: #3ddc5f;
    --ac-bg: rgba(20, 120, 62, 0.42);
    --ac-border: #3ddc5f;
    --ac-ink: #c6f9d1;
    --fts-bg: linear-gradient(180deg, rgba(61, 220, 95, 0.48), rgba(16, 128, 66, 0.65));
    --fts-border: #86efac;
    --fts-ink: #f0fdf4;
    --pending: #f2b134;
    --pending-bg: rgba(242, 177, 52, 0.25);
    --pending-ink: #fde68a;
    --wa: #d7263d;
    --wa-bg: rgba(215, 38, 61, 0.28);
    --wa-ink: #fecdd3;
    --empty-bg: rgba(255, 255, 255, 0.03);
    --empty-border: rgba(158, 180, 214, 0.18);
    --empty-ink: rgba(158, 180, 214, 0.42);
    --gold: #f2b134;
    --silver: #cbd5e1;
    --bronze: #f97316;
    --checker-a: #0085ca;
    --checker-b: #0b1f4b;
    --header-h: 76px;
  }

  /* PSUT ACM Arena Daylight Theme (Sky Halftone + Cream Paper + Hard Pixel Shadows) */
  [data-theme="arena"] {
    --acm: #0085ca;
    --acm-btn: #005f91;
    --acm-btn-hover: #004c75;
    --acm-bright: #005f91;
    --navy: #0b1f4b;
    --ink: #13162b;
    --muted: #3c4764;
    --bg: #cfe8f7;
    --bg-dot: rgba(0, 133, 202, 0.16);
    --topbar-bg: #f5f0e3;
    --panel: #f5f0e3;
    --panel-hi: #e9dfc4;
    --row-alt: #ffffff;
    --border: #13162b;
    --border-strong: #13162b;
    --shadow-color: #13162b;
    --crt-bg: #0f2a1a;
    --crt-ink: #3ddc5f;
    --phosphor: #147a3e;
    --ac-bg: #d1fae5;
    --ac-border: #059669;
    --ac-ink: #064e3b;
    --fts-bg: linear-gradient(180deg, #10b981, #047857);
    --fts-border: #064e3b;
    --fts-ink: #ffffff;
    --pending: #b45309;
    --pending-bg: #fef3c7;
    --pending-ink: #78350f;
    --wa: #b91c1c;
    --wa-bg: #fee2e2;
    --wa-ink: #7f1d1d;
    --empty-bg: rgba(19, 22, 43, 0.04);
    --empty-border: rgba(19, 22, 43, 0.2);
    --empty-ink: rgba(19, 22, 43, 0.42);
    --gold: #d97706;
    --silver: #64748b;
    --bronze: #c2410c;
    --checker-a: #0085ca;
    --checker-b: #f5f0e3;
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background-color: var(--bg);
    background-image: radial-gradient(var(--bg-dot) 1.4px, transparent 1.4px);
    background-size: 16px 16px;
    color: var(--ink);
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    min-height: 100vh;
  }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }

  /* Sticky Top Console Bar + Arena Checker Strip */
  .topbar-wrap {
    position: sticky;
    top: 0;
    z-index: 30;
  }
  header {
    background: var(--topbar-bg);
    backdrop-filter: blur(8px);
    border-bottom: 3px solid var(--border);
    padding: 10px 18px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .checker-strip {
    height: 8px;
    background-image: conic-gradient(var(--checker-a) 25%, var(--checker-b) 0 50%, var(--checker-a) 0 75%, var(--checker-b) 0);
    background-size: 8px 8px;
    border-bottom: 2px solid var(--border);
  }
  .brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .pxl-mascot {
    flex-shrink: 0;
    filter: drop-shadow(2px 2px 0 rgba(0, 0, 0, 0.45));
    animation: pxl-bob 2.6s ease-in-out infinite;
  }
  @keyframes pxl-bob {
    0%, 100% { transform: translateY(0); }
    50% { transform: translateY(-2px); }
  }
  .badge-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .badge-pxl {
    background: var(--acm-btn);
    color: #fff;
    font-weight: 900;
    font-size: 11px;
    letter-spacing: 0.12em;
    padding: 3px 8px;
    border: 2px solid var(--border-strong);
    box-shadow: 2px 2px 0 var(--shadow-color);
  }
  .badge-icpc {
    background: var(--crt-bg);
    color: var(--crt-ink);
    font-weight: 800;
    font-size: 11px;
    letter-spacing: 0.08em;
    padding: 3px 8px;
    border: 2px solid var(--crt-ink);
  }
  h1 {
    margin: 2px 0 0;
    font-size: clamp(16px, 2vw, 22px);
    font-weight: 900;
    letter-spacing: 0.02em;
    line-height: 1.2;
  }
  .meta { color: var(--muted); font-size: 12px; margin-top: 2px; font-weight: 600; }

  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
  button {
    appearance: none;
    background: var(--panel);
    color: var(--ink);
    border: 2px solid var(--border);
    box-shadow: 2px 2px 0 var(--shadow-color);
    padding: 6px 11px;
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.04em;
    cursor: pointer;
    border-radius: 2px;
    transition: background 100ms ease, border-color 100ms ease, transform 60ms ease, box-shadow 60ms ease;
  }
  button:hover:not(:disabled) { background: var(--panel-hi); border-color: var(--acm-bright); }
  button:active:not(:disabled) { transform: translate(2px, 2px); box-shadow: none; }
  button:focus-visible { outline: 3px solid #f2b134; outline-offset: 2px; }
  button:disabled { opacity: 0.52; cursor: not-allowed; box-shadow: none; }
  button.primary { background: var(--acm-btn); border-color: var(--border-strong); color: #fff; }
  button.primary:disabled { background: var(--panel-hi); color: var(--muted); border-color: var(--border); }
  button.primary:hover:not(:disabled) { background: var(--acm-btn-hover); }
  button.active { background: #f2b134; border-color: #13162b; color: #13162b; }
  button.danger { background: #b91c1c; border-color: #fca5a5; color: #fff; }
  button.danger:hover:not(:disabled) { background: #dc2626; }

  /* CRT Scanline Stage Event Ticker (Arena signature) */
  .banner {
    margin: 12px 18px 0;
    padding: 10px 16px;
    border: 3px solid var(--border);
    box-shadow: 3px 3px 0 var(--shadow-color);
    background: var(--crt-bg);
    color: var(--crt-ink);
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 14px;
    font-weight: 800;
    min-height: 46px;
    text-shadow: 0 0 8px rgba(61, 220, 95, 0.35);
  }
  .banner::after {
    content: "";
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: repeating-linear-gradient(to bottom, rgba(0, 0, 0, 0.2) 0 1px, transparent 1px 3px);
  }
  .banner > * { position: relative; z-index: 1; }
  .banner.ac { border-color: #3ddc5f; color: #86efac; }
  .banner.wa { border-color: #d7263d; color: #fda4af; text-shadow: 0 0 8px rgba(215, 38, 61, 0.4); }
  .banner.hi { border-color: #f2b134; color: #fde68a; text-shadow: 0 0 8px rgba(242, 177, 52, 0.4); }
  .banner.done { border-color: #f2b134; background: #141933; color: #fde047; text-shadow: 0 0 10px rgba(250, 204, 21, 0.45); }
  .banner-prog {
    font-size: 12px;
    opacity: 0.92;
    padding: 2px 8px;
    border: 1px solid currentColor;
    background: rgba(0, 0, 0, 0.28);
  }
  .confirm-bar {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  main { padding: 12px 18px 56px; }
  .board-wrap { padding-bottom: 4px; }
  .board-inner { width: 100%; }

  .board-head, .row {
    display: grid;
    align-items: center;
    gap: 6px;
    padding: 8px 12px;
  }
  .board-head {
    position: sticky;
    top: var(--header-h, 76px);
    z-index: 20;
    background: var(--topbar-bg);
    border: 3px solid var(--border);
    box-shadow: 3px 3px 0 var(--shadow-color);
    font-size: 12px;
    font-weight: 900;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .prob-head {
    text-align: center;
    padding: 4px 2px;
    border-bottom: 4px solid var(--pcolor, var(--acm));
    color: var(--ink);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
  }
  .balloon-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--pcolor, var(--acm));
    border: 1.5px solid rgba(255, 255, 255, 0.7);
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.35);
    flex-shrink: 0;
  }

  .rows {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 8px;
  }
  .row {
    background: var(--panel);
    border: 2px solid var(--border);
    box-shadow: 3px 3px 0 var(--shadow-color);
    will-change: transform;
    transition: background 180ms ease, border-color 180ms ease, box-shadow 180ms ease;
  }
  .row:nth-child(even) { background: var(--row-alt); }
  .row.active-row {
    background: var(--panel-hi);
    border: 3px solid #f2b134;
    box-shadow: 0 0 0 2px rgba(242, 177, 52, 0.35), 4px 4px 0 var(--shadow-color);
    position: relative;
    z-index: 5;
  }
  .row.finalized { border-left: 6px solid var(--acm); }
  .row.medal-gold {
    border-color: var(--gold);
    border-left: 8px solid var(--gold);
    background: linear-gradient(90deg, rgba(242, 177, 52, 0.22), var(--panel) 48%);
  }
  .row.medal-silver {
    border-color: var(--silver);
    border-left: 8px solid var(--silver);
    background: linear-gradient(90deg, rgba(203, 213, 225, 0.22), var(--panel) 48%);
  }
  .row.medal-bronze {
    border-color: var(--bronze);
    border-left: 8px solid var(--bronze);
    background: linear-gradient(90deg, rgba(249, 115, 22, 0.22), var(--panel) 48%);
  }

  .rank {
    font-size: 20px;
    font-weight: 900;
    text-align: center;
    color: var(--ink);
    line-height: 1.1;
  }
  .climb-tag {
    display: inline-block;
    margin-top: 3px;
    padding: 1px 5px;
    font-size: 10px;
    font-weight: 900;
    background: #147a3e;
    color: #fff;
    border: 1px solid #3ddc5f;
  }
  .medal-tag {
    display: inline-block;
    font-size: 9px;
    font-weight: 900;
    padding: 2px 5px;
    margin-top: 3px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    border: 1.5px solid #13162b;
  }
  .medal-tag.gold { background: #facc15; color: #13162b; }
  .medal-tag.silver { background: #e2e8f0; color: #13162b; }
  .medal-tag.bronze { background: #fb923c; color: #13162b; }

  .team-cell {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .focus-pip {
    width: 10px;
    height: 10px;
    background: #f2b134;
    border: 2px solid #13162b;
    flex-shrink: 0;
    display: none;
  }
  .row.active-row .focus-pip {
    display: inline-block;
    animation: blink 0.8s steps(1) infinite;
  }
  @keyframes blink { 50% { opacity: 0.2; } }
  .team-avatar {
    width: 36px;
    height: 36px;
    object-fit: cover;
    border: 2px solid var(--border);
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
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .score {
    text-align: center;
    font-weight: 900;
    font-size: 20px;
    color: var(--phosphor);
  }
  .penalty {
    text-align: center;
    font-size: 13px;
    font-weight: 700;
    color: var(--muted);
  }

  /* Classic ICPC Resolver Problem Tile (with letter + balloon accent bar per cell!) */
  .pcell {
    text-align: center;
    padding: 4px 2px 5px;
    min-height: 46px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    border: 2px solid var(--empty-border);
    border-top: 4px solid var(--pcolor, var(--acm));
    font-size: 12px;
    font-weight: 900;
    line-height: 1.15;
    position: relative;
  }
  .pcell .plet {
    font-size: 9px;
    font-weight: 800;
    opacity: 0.72;
    letter-spacing: 0.05em;
    margin-bottom: 1px;
  }
  .pcell.empty { color: var(--empty-ink); background: var(--empty-bg); border-top-color: var(--empty-border); }
  .pcell.ac { background: var(--ac-bg); border-color: var(--ac-border); border-top-color: var(--pcolor, var(--ac-border)); color: var(--ac-ink); }
  .pcell.fts { background: var(--fts-bg); border-color: var(--fts-border); border-top-color: var(--pcolor, var(--fts-border)); color: var(--fts-ink); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.25); }
  .pcell.pending { background: var(--pending-bg); border-color: var(--pending); border-top-color: var(--pcolor, var(--pending)); color: var(--pending-ink); }
  .pcell.wa { background: var(--wa-bg); border-color: var(--wa); border-top-color: var(--pcolor, var(--wa)); color: var(--wa-ink); }
  .pcell.highlighting {
    background: #f2b134;
    border-color: #ffffff;
    border-top-color: #13162b;
    color: #13162b;
    animation: pulse 0.5s ease-in-out infinite alternate;
  }
  .pcell.highlighting .plet { opacity: 1; color: #13162b; }
  .pcell .sub { font-size: 10px; font-weight: 700; opacity: 0.9; }
  @keyframes pulse {
    from { transform: scale(1); box-shadow: 0 0 0 0 rgba(242, 177, 52, 0.65); }
    to { transform: scale(1.07); box-shadow: 0 0 18px 3px rgba(242, 177, 52, 0.85); }
  }

  .hud {
    position: fixed;
    bottom: 0;
    left: 0;
    right: 0;
    z-index: 40;
    background: var(--topbar-bg);
    border-top: 2px solid var(--border);
    padding: 5px 16px;
    font-size: 11px;
    font-weight: 700;
    color: var(--muted);
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 12px;
  }
  .hud kbd {
    background: var(--panel-hi);
    border: 1.5px solid var(--border);
    padding: 1px 5px;
    color: var(--ink);
    font-weight: 900;
  }
  .hidden { display: none !important; }

  /* Official ICPC Resolver Awards Ceremony Overlay (Slide Mode + Grid Overview) */
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 50;
    background: rgba(5, 10, 24, 0.93);
    backdrop-filter: blur(10px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .overlay-card {
    max-width: 980px;
    width: 100%;
    max-height: 90vh;
    overflow-y: auto;
    background: var(--panel);
    color: var(--ink);
    border: 3px solid var(--gold);
    box-shadow: 6px 6px 0 var(--shadow-color);
    padding: 22px 24px;
  }
  .overlay-head {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    border-bottom: 2px solid var(--border);
    padding-bottom: 14px;
  }
  .awards-warn {
    margin-top: 12px;
    padding: 8px 12px;
    border: 2px solid #f2b134;
    background: rgba(242, 177, 52, 0.16);
    color: var(--pending-ink);
    font-size: 12px;
    font-weight: 800;
  }
  .slide-stage {
    margin-top: 18px;
    padding: 28px 24px;
    border: 3px solid var(--gold);
    background: var(--crt-bg);
    color: #f8fafc;
    text-align: center;
    box-shadow: 4px 4px 0 var(--shadow-color);
  }
  .slide-stage.silver { border-color: var(--silver); }
  .slide-stage.bronze { border-color: var(--bronze); }
  .slide-stage.fts { border-color: #3ddc5f; }
  .slide-kicker {
    font-size: 13px;
    font-weight: 900;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #fde047;
  }
  .slide-title {
    margin: 10px 0 18px;
    font-size: clamp(24px, 4vw, 38px);
    font-weight: 900;
    color: #ffffff;
  }
  .slide-winners {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-items: center;
  }
  .slide-winners li {
    font-size: clamp(20px, 3vw, 30px);
    font-weight: 900;
    color: #3ddc5f;
    padding: 8px 18px;
    border: 2px solid rgba(61, 220, 95, 0.55);
    background: rgba(11, 31, 75, 0.72);
    min-width: min(460px, 100%);
  }
  .slide-nav {
    margin-top: 16px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
  }
  .awards-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px;
    margin-top: 16px;
  }
  .award-box {
    background: var(--row-alt);
    border: 2px solid var(--border);
    box-shadow: 3px 3px 0 var(--shadow-color);
    padding: 12px 14px;
  }
  .award-box.gold { border-color: var(--gold); border-left: 6px solid var(--gold); }
  .award-box.silver { border-color: var(--silver); border-left: 6px solid var(--silver); }
  .award-box.bronze { border-color: var(--bronze); border-left: 6px solid var(--bronze); }
  .award-title { font-size: 12px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.08em; color: var(--acm-bright); }
  .award-teams { margin: 6px 0 0; padding: 0; list-style: none; font-size: 15px; font-weight: 800; }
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
<div id="topbar-wrap" class="topbar-wrap">
  <header id="topbar">
    <div class="brand">
      ${renderPxlSvg("pxl-mascot", 42, "idle")}
      <div style="min-width:0">
        <div class="badge-row">
          <span class="badge-pxl mono">PSUT ACM · PXL ARENA</span>
          <span class="badge-icpc mono">ICPC RESOLVER</span>
        </div>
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
      <button type="button" id="btn-theme" title="T">THEME: STAGE</button>
      <button type="button" id="btn-sound" aria-pressed="true" title="M">🔊 ON</button>
      <button type="button" id="btn-all" title="S">REVEAL ALL</button>
      <button type="button" id="btn-reset" title="R">RESET</button>
      <button type="button" id="btn-fs" title="F">⛶ FULL</button>
    </div>
  </header>
  <div class="checker-strip" aria-hidden="true"></div>
</div>

<div id="status-banner" class="banner mono" role="status" aria-live="polite">
  <span id="banner-text">&gt; FROZEN STANDINGS READY. PRESS SPACE OR NEXT STEP TO RESOLVE BOTTOM-TO-TOP_</span>
  <div id="confirm-bar" class="confirm-bar hidden">
    <span id="confirm-label"></span>
    <button type="button" id="btn-confirm-yes" class="danger">CONFIRM</button>
    <button type="button" id="btn-confirm-no">CANCEL</button>
  </div>
  <span id="banner-progress" class="banner-prog"></span>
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
  <span><kbd>T</kbd> Theme</span>
  <span><kbd>M</kbd> Sound</span>
  <span><kbd>S</kbd> Reveal All</span>
  <span><kbd>R</kbd> Reset</span>
  <span><kbd>F</kbd> Fullscreen</span>
  <span><kbd>H</kbd> HUD</span>
</div>

<div id="awards-overlay" class="overlay hidden" role="dialog" aria-modal="true" aria-label="Contest Awards">
  <div class="overlay-card">
    <div class="overlay-head">
      <div style="display:flex;align-items:center;gap:12px;">
        ${renderPxlSvg("pxl-awards", 44, "wow")}
        <div>
          <div class="mono" style="font-size:12px;color:var(--gold);font-weight:900;letter-spacing:0.1em;">PSUT ACM · OFFICIAL CLOSING CEREMONY</div>
          <h2 style="margin:3px 0 0;font-size:22px;font-weight:900;">🏆 Awards &amp; Medal Podium</h2>
        </div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <button type="button" id="btn-awards-mode">ALL AWARDS GRID</button>
        <button type="button" id="btn-close-awards">CLOSE (Esc)</button>
      </div>
    </div>
    <div id="awards-warn" class="awards-warn mono hidden">Note: standings are not fully resolved yet — previewing final official awards.</div>
    <div id="awards-slide-wrap">
      <div id="awards-slide" class="slide-stage"></div>
      <div class="slide-nav mono">
        <button type="button" id="btn-slide-prev">◀ PREV AWARD</button>
        <span id="slide-counter" style="font-weight:800;font-size:13px;"></span>
        <button type="button" id="btn-slide-next" class="primary">NEXT AWARD ▶</button>
      </div>
    </div>
    <div id="awards-grid" class="awards-grid hidden"></div>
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
  const PXL_MOUTH_D = {
    idle: "${PXL_MOUTHS.idle.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("")}",
    happy: "${PXL_MOUTHS.happy.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("")}",
    think: "${PXL_MOUTHS.think.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("")}",
    wow: "${PXL_MOUTHS.wow.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("")}",
  };

  function setPxlMood(mood) {
    const m = document.querySelector("#pxl-mascot .pxl-mouth");
    if (m && PXL_MOUTH_D[mood]) m.setAttribute("d", PXL_MOUTH_D[mood]);
  }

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
  let awardsMode = "slides";
  let slideIdx = 0;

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
      ? \`64px minmax(180px, 1.5fr) 50px 58px repeat(\${PROBLEMS.length}, minmax(54px, 1fr))\`
      : "64px minmax(180px, 1.5fr) 50px 58px";

  const boardInner = document.querySelector(".board-inner");
  if (boardInner && PROBLEMS.length > 0) {
    boardInner.style.minWidth = \`\${360 + PROBLEMS.length * 60}px\`;
  }

  const topbarWrap = document.getElementById("topbar-wrap");
  const headEl = document.getElementById("board-head");
  const rowsEl = document.getElementById("rows");
  const bannerEl = document.getElementById("status-banner");
  const bannerText = document.getElementById("banner-text");
  const bannerProg = document.getElementById("banner-progress");
  const confirmBar = document.getElementById("confirm-bar");
  const confirmLabel = document.getElementById("confirm-label");
  const metaEl = document.getElementById("contest-meta");

  function syncHeaderHeight() {
    document.documentElement.style.setProperty("--header-h", \`\${topbarWrap.offsetHeight}px\`);
  }
  syncHeaderHeight();
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(syncHeaderHeight).observe(topbarWrap);
  } else {
    window.addEventListener("resize", syncHeaderHeight);
  }

  metaEl.textContent = \`\${DATA.finalRows.length} TEAMS · \${PROBLEMS.length} PROBLEMS · \${DATA.contest.durationMin}M (\${DATA.contest.freezeMinutes}M FREEZE)\`;

  headEl.style.gridTemplateColumns = gridTemplate;
  headEl.innerHTML =
    \`<div style="text-align:center">#</div><div>Team</div><div style="text-align:center">Slv</div><div style="text-align:center">Pen</div>\` +
    PROBLEMS.map((p) => {
      const col = sanitizeHexColor(p.balloonColor);
      return \`<div class="prob-head" style="--pcolor:\${col}" title="\${escapeText(p.title)}"><span class="balloon-dot"></span><span>\${escapeText(p.letter)}</span></div>\`;
    }).join("");

  const rowNodes = new Map();

  function buildRowElement(row) {
    const el = document.createElement("div");
    el.className = "row";
    el.style.gridTemplateColumns = gridTemplate;

    const rankEl = document.createElement("div");
    rankEl.className = "rank mono";

    const teamCell = document.createElement("div");
    teamCell.className = "team-cell";
    const pip = document.createElement("span");
    pip.className = "focus-pip";
    pip.setAttribute("aria-hidden", "true");
    teamCell.appendChild(pip);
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

    const cellEls = PROBLEMS.map((p) => {
      const cell = document.createElement("div");
      cell.className = "pcell empty mono";
      cell.style.setProperty("--pcolor", sanitizeHexColor(p.balloonColor));
      el.appendChild(cell);
      return cell;
    });

    el._refs = { rankEl, scoreEl, penEl, cellEls, lastRankHtml: "", lastCellKeys: [] };
    return el;
  }

  function renderCellContent(c) {
    const letTag = \`<span class="plet">\${escapeText(c.letter)}</span>\`;
    if (c.revealState === "highlighting") {
      return { cls: "pcell highlighting mono", html: \`\${letTag}?\${c.pending > 1 ? c.pending : ""}<span class="sub">JUDGING</span>\` };
    }
    if (c.pending > 0) {
      return { cls: "pcell pending mono", html: \`\${letTag}?\${c.pending}<span class="sub">\${c.attempts > 0 ? "-" + c.attempts : "frozen"}</span>\` };
    }
    if (c.solved) {
      const tries = c.attempts > 0 ? "+" + c.attempts : "+";
      const prefix = c.firstToSolve ? "★" : "";
      return { cls: \`pcell \${c.firstToSolve ? "fts" : "ac"} mono\`, html: \`\${letTag}\${prefix}\${tries}<span class="sub">\${c.time ?? 0}m</span>\` };
    }
    if (c.attempts > 0) {
      return { cls: "pcell wa mono", html: \`\${letTag}-\${c.attempts}<span class="sub">WA</span>\` };
    }
    return { cls: "pcell empty mono", html: \`\${letTag}·\` };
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
    const climbDeltaByTeam =
      state.lastEvent?.kind === "reveal_ac" &&
      state.lastEvent.oldRank > 0 &&
      state.lastEvent.newRank > 0 &&
      state.lastEvent.oldRank > state.lastEvent.newRank
        ? { teamId: state.lastEvent.teamId, delta: state.lastEvent.oldRank - state.lastEvent.newRank }
        : null;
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
      const climbHtml =
        climbDeltaByTeam && climbDeltaByTeam.teamId === row.teamId
          ? \`<div><span class="climb-tag">▲+\${climbDeltaByTeam.delta}</span></div>\`
          : "";
      const rankHtml = \`\${rankLabel}\${medal ? \`<div><span class="medal-tag \${medal}">\${medal}</span></div>\` : ""}\${climbHtml}\`;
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

    // Status banner + PXL mascot mood
    const finalizedCount = state.rows.filter((r) => r.finalized).length;
    const pendingTotal = state.rows.reduce((acc, r) => acc + r.problems.filter((p) => p.pending > 0).length, 0);
    bannerProg.textContent = \`FINALIZED \${finalizedCount}/\${state.rows.length} · PENDING \${pendingTotal}\`;

    const ev = state.lastEvent;
    bannerEl.className = "banner mono";
    if (state.done) {
      bannerEl.classList.add("done");
      setPxlMood("wow");
      const top = state.rows.find((r) => r.rank === 1) ?? state.rows[0];
      bannerText.textContent = top
        ? \`🏆 RESOLVER COMPLETE — CHAMPION: \${top.teamName} (\${top.solved} SOLVED, \${top.penalty} PEN)! PRESS C FOR AWARDS.\`
        : "🏆 RESOLVER COMPLETE!";
    } else if (!ev) {
      setPxlMood("idle");
      bannerText.textContent = "> FROZEN STANDINGS READY. PRESS SPACE OR NEXT STEP TO RESOLVE BOTTOM-TO-TOP_";
    } else if (ev.kind === "highlight") {
      bannerEl.classList.add("hi");
      setPxlMood("think");
      const rk = ev.rank > 0 ? \`RANK #\${ev.rank}\` : "UNOFFICIAL";
      bannerText.textContent = \`▶ \${rk} · \${ev.teamName} — CHECKING PROBLEM \${ev.letter}…\`;
    } else if (ev.kind === "reveal_ac") {
      bannerEl.classList.add("ac");
      setPxlMood(ev.firstToSolve || (ev.oldRank > 0 && ev.newRank > 0 && ev.oldRank - ev.newRank >= 3) ? "wow" : "happy");
      const jump = ev.oldRank > 0 && ev.newRank > 0 && ev.oldRank > ev.newRank ? \` · CLIMBED #\${ev.oldRank} → #\${ev.newRank}!\` : "";
      bannerText.textContent = \`✓ \${ev.firstToSolve ? "★ FIRST TO SOLVE! " : ""}\${ev.teamName} SOLVED PROBLEM \${ev.letter}\${jump}\`;
    } else if (ev.kind === "reveal_wa") {
      bannerEl.classList.add("wa");
      setPxlMood("idle");
      bannerText.textContent = \`✗ \${ev.teamName} — PROBLEM \${ev.letter} REJECTED.\`;
    } else if (ev.kind === "finalize") {
      setPxlMood("happy");
      const rk = ev.rank > 0 ? \`RANK #\${ev.rank}\` : "UNOFFICIAL";
      bannerText.textContent = \`✓ FINALIZED \${rk}: \${ev.teamName} (\${ev.solved} SOLVED, \${ev.penalty} PEN)\`;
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

  function toggleTheme() {
    const html = document.documentElement;
    const next = html.getAttribute("data-theme") === "arena" ? "stage" : "arena";
    html.setAttribute("data-theme", next);
    document.getElementById("btn-theme").textContent = next === "arena" ? "THEME: ARENA" : "THEME: STAGE";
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

    const slideWrap = document.getElementById("awards-slide-wrap");
    const grid = document.getElementById("awards-grid");
    const modeBtn = document.getElementById("btn-awards-mode");

    if (AWARDS.length === 0) {
      slideWrap.classList.add("hidden");
      grid.classList.remove("hidden");
      grid.innerHTML = "<p>No awards computed.</p>";
      return;
    }

    if (awardsMode === "slides") {
      slideWrap.classList.remove("hidden");
      grid.classList.add("hidden");
      modeBtn.textContent = "ALL AWARDS GRID";
      slideIdx = Math.max(0, Math.min(AWARDS.length - 1, slideIdx));
      const a = AWARDS[slideIdx];
      const stage = document.getElementById("awards-slide");
      const cls = a.id.includes("silver")
        ? "silver"
        : a.id.includes("bronze")
          ? "bronze"
          : a.id.startsWith("first-to-solve")
            ? "fts"
            : "";
      stage.className = "slide-stage" + (cls ? " " + cls : "");
      const kicker = a.id === "winner"
        ? "🏆 CONTEST CHAMPION"
        : a.id.includes("gold")
          ? "🥇 GOLD MEDALISTS"
          : a.id.includes("silver")
            ? "🥈 SILVER MEDALISTS"
            : a.id.includes("bronze")
              ? "🥉 BRONZE MEDALISTS"
              : a.id.startsWith("first-to-solve")
                ? "★ FIRST TO SOLVE"
                : "🎖 SPECIAL AWARD";
      const winners = (a.team_ids || [])
        .map((tid) => \`<li>\${escapeText(teamNameById.get(tid) || tid)}</li>\`)
        .join("");
      stage.innerHTML = \`<div class="slide-kicker mono">\${kicker}</div><div class="slide-title">\${escapeText(a.citation)}</div><ul class="slide-winners">\${winners}</ul>\`;
      document.getElementById("slide-counter").textContent = \`SLIDE \${slideIdx + 1} / \${AWARDS.length}\`;
      document.getElementById("btn-slide-prev").disabled = slideIdx === 0;
      document.getElementById("btn-slide-next").disabled = slideIdx >= AWARDS.length - 1;
    } else {
      slideWrap.classList.add("hidden");
      grid.classList.remove("hidden");
      modeBtn.textContent = "STAGE SLIDE MODE";
      grid.innerHTML = AWARDS.map((a) => {
        const cls = a.id.includes("gold") || a.id === "winner" ? "gold" : a.id.includes("silver") ? "silver" : a.id.includes("bronze") ? "bronze" : "";
        const names = (a.team_ids || []).map((tid) => \`<li>\${escapeText(teamNameById.get(tid) || tid)}</li>\`).join("");
        return \`<div class="award-box \${cls}"><div class="award-title mono">\${escapeText(a.citation)}</div><ul class="award-teams">\${names}</ul></div>\`;
      }).join("");
    }
  }

  function toggleAwards(force) {
    const ov = document.getElementById("awards-overlay");
    const open = force !== undefined ? force : ov.classList.contains("hidden");
    if (open) {
      lastFocusedEl = document.activeElement;
      slideIdx = 0;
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
  document.getElementById("btn-theme").addEventListener("click", toggleTheme);
  document.getElementById("btn-close-awards").addEventListener("click", () => toggleAwards(false));
  document.getElementById("btn-awards-mode").addEventListener("click", () => {
    awardsMode = awardsMode === "slides" ? "grid" : "slides";
    renderAwards();
  });
  document.getElementById("btn-slide-prev").addEventListener("click", () => {
    if (slideIdx > 0) { slideIdx -= 1; renderAwards(); }
  });
  document.getElementById("btn-slide-next").addEventListener("click", () => {
    if (slideIdx < AWARDS.length - 1) { slideIdx += 1; renderAwards(); }
  });
  document.getElementById("awards-overlay").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) toggleAwards(false);
  });
  document.getElementById("btn-sound").addEventListener("click", (e) => {
    soundOn = !soundOn;
    e.currentTarget.setAttribute("aria-pressed", String(soundOn));
    e.currentTarget.textContent = soundOn ? "🔊 ON" : "🔇 OFF";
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
    document.getElementById("btn-fs").textContent = document.fullscreenElement ? "⛶ EXIT" : "⛶ FULL";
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
      if (e.key.toLowerCase() === "c") { toggleAwards(false); return; }
      if (awardsMode === "slides") {
        if (e.key === "ArrowRight" || e.code === "Space") { e.preventDefault(); document.getElementById("btn-slide-next").click(); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); document.getElementById("btn-slide-prev").click(); }
      }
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
    else if (e.key.toLowerCase() === "t") toggleTheme();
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
