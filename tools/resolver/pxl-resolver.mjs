#!/usr/bin/env node
// Standalone Offline PXL ICPC Resolver CLI (zero external dependencies, Node 20+).
// Inspired by official ICPC Tools `resolver.sh` + `awards.sh`.
//
// Usage:
//   ./pxl-resolver.mjs --demo
//   ./pxl-resolver.mjs --feed contest-event-feed.ndjson --gold 1 --silver 2 --bronze 3
//   ./pxl-resolver.mjs --feed contest-event-feed.ndjson --awards-out awards.json
//   ./pxl-resolver.mjs --feed contest-event-feed.ndjson --bundle stage-resolver.html

import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildClicsAwards } from "./lib/awards.mjs";
import { buildDemoContestData, computeResolverDataset, parseContestFile } from "./lib/clics-parser.mjs";
import { renderStageHtml } from "./lib/stage-html.mjs";

const MEDIA_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".svg"];
const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

function printHelp() {
  console.log(`PXL ICPC Resolver — Standalone Offline Stage Resolver & Awards Tool

Usage:
  node tools/resolver/pxl-resolver.mjs [options] [feed-file]

Input options:
  --feed <path>, -f       Contest file: CLICS .ndjson, PXL .json, or Ghost .dat
  --demo                  Run built-in 14-team PSUT ICPC closing-ceremony rehearsal
  --freeze <minutes>      Override freeze duration in minutes (default: from feed)
  --include-unofficial    Include unofficial / guest teams on the scoreboard

Medal & awards options:
  --gold <n>              Gold medal count (default: 1)
  --silver <n>            Silver medal count (default: 2)
  --bronze <n>            Bronze medal count (default: 3)
  --awards-config <path>  Optional JSON array of custom awards [{ id, citation, team_ids }]
  --awards-out <path>     Write official ICPC awards.json and exit (headless mode)

Output & stage server options:
  --bundle <path>         Write a single self-contained offline .html file and exit
  --media <dir>           Optional local folder with teams/<id>.{png,jpg,jpeg,webp,svg} (server mode only)
  --port <n>, -p          Localhost server port (default: 8088, bound to 127.0.0.1)
  --no-open               Do not auto-open the system browser
  -h, --help              Show this help message
`);
}

function parseStrictInt(flag, raw, min, max) {
  const s = String(raw ?? "").trim();
  if (!/^\d+$/.test(s)) throw new Error(`Invalid ${flag}: must be an integer ${min}..${max}`);
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`Invalid ${flag}: must be an integer ${min}..${max}`);
  }
  return n;
}

function parseStrictNonNegFloat(flag, raw) {
  const s = String(raw ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`Invalid ${flag}: must be a non-negative number`);
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid ${flag}: must be a non-negative number`);
  return n;
}

export function parseArgs(argv) {
  const opts = {
    feed: null,
    demo: false,
    freezeMinutes: null,
    includeUnofficial: false,
    gold: 1,
    silver: 2,
    bronze: 3,
    awardsConfig: null,
    awardsOut: null,
    bundle: null,
    mediaDir: null,
    port: 8088,
    openBrowser: true,
    help: false,
  };

  // Expand `--flag=value` into `--flag`, `value` for ergonomic CLI usage.
  const expanded = [];
  for (const arg of argv) {
    if (arg.startsWith("--") && arg.includes("=")) {
      const eq = arg.indexOf("=");
      expanded.push(arg.slice(0, eq), arg.slice(eq + 1));
    } else {
      expanded.push(arg);
    }
  }

  const requireVal = (flag, i) => {
    if (i + 1 >= expanded.length) throw new Error(`Missing value for ${flag}`);
    return expanded[i + 1];
  };

  for (let i = 0; i < expanded.length; i++) {
    const a = expanded[i];
    if (a === "-h" || a === "--help") opts.help = true;
    else if (a === "--demo") opts.demo = true;
    else if (a === "--include-unofficial") opts.includeUnofficial = true;
    else if (a === "--no-open") opts.openBrowser = false;
    else if (a === "--feed" || a === "-f") opts.feed = requireVal(a, i++);
    else if (a === "--freeze") opts.freezeMinutes = parseStrictNonNegFloat(a, requireVal(a, i++));
    else if (a === "--gold") opts.gold = parseStrictInt(a, requireVal(a, i++), 0, 200);
    else if (a === "--silver") opts.silver = parseStrictInt(a, requireVal(a, i++), 0, 200);
    else if (a === "--bronze") opts.bronze = parseStrictInt(a, requireVal(a, i++), 0, 200);
    else if (a === "--awards-config") opts.awardsConfig = requireVal(a, i++);
    else if (a === "--awards-out") opts.awardsOut = requireVal(a, i++);
    else if (a === "--bundle") opts.bundle = requireVal(a, i++);
    else if (a === "--media") opts.mediaDir = requireVal(a, i++);
    else if (a === "--port" || a === "-p") opts.port = parseStrictInt(a, requireVal(a, i++), 1, 65535);
    else if (!a.startsWith("-") && !opts.feed) opts.feed = a;
    else throw new Error(`Unknown argument: ${a}`);
  }

  return opts;
}

/**
 * Safely resolve a team/org photo file inside `mediaDir` with strict realpath symlink containment.
 */
export function resolveSafeMediaFile(mediaDir, subdir, rawId) {
  if (!mediaDir || (subdir !== "teams" && subdir !== "orgs")) return null;
  const safeId = String(rawId ?? "").trim();
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(safeId) || safeId === "." || safeId === "..") return null;

  let realBase;
  try {
    realBase = fs.realpathSync(path.resolve(mediaDir, subdir));
  } catch {
    return null;
  }

  for (const ext of MEDIA_EXTS) {
    const candidate = path.resolve(realBase, `${safeId}${ext}`);
    if (!candidate.startsWith(realBase + path.sep)) continue;
    try {
      const realCandidate = fs.realpathSync(candidate);
      if (!realCandidate.startsWith(realBase + path.sep)) continue;
      if (fs.statSync(realCandidate).isFile()) {
        return { filePath: realCandidate, contentType: MIME_BY_EXT[ext] };
      }
    } catch {
      // File missing or unreadable; try next extension.
    }
  }
  return null;
}

function tryOpenBrowser(url) {
  const plat = process.platform;
  if (plat === "darwin") {
    execFile("open", [url], () => {});
  } else if (plat === "win32") {
    execFile("cmd", ["/c", "start", "", url], () => {});
  } else {
    execFile("xdg-open", [url], () => {});
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  if (!opts.demo && !opts.feed) {
    printHelp();
    console.error("Error: pass --feed <path> (CLICS .ndjson / PXL .json / Ghost .dat) or --demo.");
    process.exit(1);
  }

  const parsed = opts.demo
    ? buildDemoContestData()
    : parseContestFile(fs.readFileSync(path.resolve(opts.feed), "utf8"), path.basename(opts.feed));

  let customAwards = [];
  if (opts.awardsConfig) {
    const rawAwards = JSON.parse(fs.readFileSync(path.resolve(opts.awardsConfig), "utf8"));
    if (!Array.isArray(rawAwards)) {
      throw new Error("--awards-config must point to a JSON array of [{ id, citation, team_ids }].");
    }
    customAwards = rawAwards;
  }

  const dataset = computeResolverDataset(parsed, {
    includeUnofficial: opts.includeUnofficial,
    freezeMinutes: opts.freezeMinutes,
  });

  const awards = buildClicsAwards(dataset, {
    gold: opts.gold,
    silver: opts.silver,
    bronze: opts.bronze,
    customAwards,
  });

  if (opts.awardsOut) {
    const outPath = path.resolve(opts.awardsOut);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(awards, null, 2)}\n`, "utf8");
    console.log(`Wrote ${awards.length} awards to ${outPath}`);
    if (!opts.bundle) return;
  }

  if (opts.bundle && opts.mediaDir) {
    console.warn("Note: --media photos are only served in local server mode and are omitted from --bundle HTML.");
  }

  const stagePayload = {
    contest: dataset.contest,
    problems: dataset.problems,
    frozenRows: dataset.frozenRows,
    finalRows: dataset.finalRows,
    awards,
    medals: { gold: opts.gold, silver: opts.silver, bronze: opts.bronze },
    hasMedia: Boolean(opts.mediaDir && !opts.bundle),
  };

  const html = renderStageHtml(stagePayload);

  if (opts.bundle) {
    const outPath = path.resolve(opts.bundle);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, html, "utf8");
    console.log(`Built standalone offline stage bundle (${Math.round(html.length / 1024)} KB): ${outPath}`);
    return;
  }

  const resolvedMedia = opts.mediaDir ? path.resolve(opts.mediaDir) : null;

  const server = http.createServer((req, res) => {
    let reqUrl;
    try {
      reqUrl = new URL(req.url || "/", `http://127.0.0.1:${opts.port}`);
    } catch {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }

    if (reqUrl.pathname === "/" || reqUrl.pathname === "/index.html") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(html);
      return;
    }

    if (reqUrl.pathname === "/awards.json") {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(`${JSON.stringify(awards, null, 2)}\n`);
      return;
    }

    if (resolvedMedia && reqUrl.pathname.startsWith("/media/")) {
      const segs = reqUrl.pathname.slice("/media/".length).split("/");
      if (segs.length === 2) {
        let decodedId;
        try {
          decodedId = decodeURIComponent(segs[1]);
        } catch {
          res.writeHead(400);
          res.end("Bad Request");
          return;
        }
        const found = resolveSafeMediaFile(resolvedMedia, segs[0], decodedId);
        if (found) {
          const stream = fs.createReadStream(found.filePath);
          stream.on("open", () => {
            res.writeHead(200, {
              "Content-Type": found.contentType,
              "Cache-Control": "public, max-age=300",
              "X-Content-Type-Options": "nosniff",
              "Content-Security-Policy": "default-src 'none'; sandbox",
            });
            stream.pipe(res);
          });
          stream.on("error", () => {
            if (!res.headersSent) {
              res.writeHead(404);
              res.end("Not Found");
            } else {
              res.destroy();
            }
          });
          return;
        }
      }
      res.writeHead(404);
      res.end("Not Found");
      return;
    }

    res.writeHead(404);
    res.end("Not Found");
  });

  server.on("error", (err) => {
    if (err && err.code === "EADDRINUSE") {
      console.error(`pxl-resolver error: port ${opts.port} is already in use. Retry with --port <other-port>.`);
    } else {
      console.error(`pxl-resolver server error: ${err instanceof Error ? err.message : String(err)}`);
    }
    process.exit(1);
  });

  server.listen(opts.port, "127.0.0.1", () => {
    const url = `http://127.0.0.1:${opts.port}`;
    console.log(`PXL ICPC Resolver running offline at ${url}`);
    console.log(`  Contest: ${dataset.contest.title}`);
    console.log(`  Teams:   ${dataset.finalRows.length} · Problems: ${dataset.problems.length} · Awards: ${awards.length}`);
    console.log(`  Keys:    Space/→ Step · ← Undo · A Auto · C Awards · F Fullscreen · H Hide HUD`);
    console.log(`  Press Ctrl+C to stop.`);
    if (opts.openBrowser) tryOpenBrowser(url);
  });
}

function isMainEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isMainEntrypoint()) {
  main().catch((err) => {
    console.error(`pxl-resolver error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
