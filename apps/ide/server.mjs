import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import next from "next";
import { WebSocketServer } from "ws";
import { createErrorAlertReporter } from "@pxl/server/discord-webhook";
import { resolveClientIp } from "@pxl/server/http";
import {
  createWindowLimiter,
  proxyFallbackRun,
  resolveFallbackRunUrl,
  validateFallbackRunPayload,
} from "./server/fallback-run.mjs";
import { createIdeServerPolicyCache } from "./server/policy.mjs";
import { createRoomHub, isValidRoomId } from "./server/rooms.mjs";
import { createRoomStore } from "./server/store.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "0.0.0.0";
const port = Number(process.env.PORT) || 3000;
const MAX_JSON_BYTES = 512 * 1024;
const MAX_FALLBACK_RUN_BYTES = 256 * 1024;
const MAX_WS_PAYLOAD = 128 * 1024;
const CREATE_WINDOW_MS = 60_000;
const CREATE_MAX_PER_WINDOW = 10;
const FALLBACK_RUN_WINDOW_MS = 60_000;
const FALLBACK_RUN_MAX_PER_WINDOW = (() => {
  const n = Number.parseInt(process.env.IDE_FALLBACK_RUN_MAX_PER_WINDOW ?? "", 10);
  return Number.isFinite(n) && n >= 30 && n <= 5_000 ? n : 300;
})();
const MAX_TOTAL_WS_CLIENTS = (() => {
  const n = Number.parseInt(process.env.IDE_MAX_TOTAL_WS_CLIENTS ?? "", 10);
  return Number.isFinite(n) && n >= 50 && n <= 10_000 ? n : 1_000;
})();
const FALLBACK_RUN_TIMEOUT_MS = 25_000;

const checkCreateRateLimit = createWindowLimiter(CREATE_WINDOW_MS, CREATE_MAX_PER_WINDOW);
const checkFallbackRunRateLimit = createWindowLimiter(FALLBACK_RUN_WINDOW_MS, FALLBACK_RUN_MAX_PER_WINDOW);
const reportServerError = createErrorAlertReporter({ service: "ide" });

function parsePathname(rawUrl) {
  try {
    return new URL(rawUrl || "/", "http://localhost").pathname;
  } catch {
    return null;
  }
}

function safeDecode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function readJsonBody(req, maxBytes = MAX_JSON_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error("Request body too large.");
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        const err = new Error("Invalid JSON body.");
        err.status = 400;
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

/** Prefer reverse-proxy headers (Traefik/Cloudflare append rightmost in x-forwarded-for). */
function clientIp(req) {
  return resolveClientIp(req.headers, (req.socket?.remoteAddress || "unknown").slice(0, 64));
}

async function main() {
  const store = createRoomStore();
  await store.init();
  console.log(`[pxl-ide] room store ready (${store.kind})`);

  const policyCache = createIdeServerPolicyCache();
  const rawFallbackEnv = (process.env.IDE_FALLBACK_RUN_URL || "").trim();
  const fallbackRunUrl = resolveFallbackRunUrl();
  if (fallbackRunUrl) {
    console.log(`[pxl-ide] fallback runner enabled (${new URL(fallbackRunUrl).origin})`);
  } else if (rawFallbackEnv) {
    console.warn("[pxl-ide] ignoring invalid IDE_FALLBACK_RUN_URL (must be https:// or internal http:// host)");
  }

  // In standalone production builds, Next.js strips build-time modules (including
  // next/dist/compiled/webpack/webpack-lib) and expects the pre-serialized config
  // from .next/required-server-files.json in __NEXT_PRIVATE_STANDALONE_CONFIG.
  if (!dev && !process.env.__NEXT_PRIVATE_STANDALONE_CONFIG) {
    const requiredFilesPath = path.join(dir, ".next", "required-server-files.json");
    if (fs.existsSync(requiredFilesPath)) {
      const { config } = JSON.parse(fs.readFileSync(requiredFilesPath, "utf8"));
      if (config) {
        process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(config);
      }
    }
  }

  const hub = createRoomHub(store, {
    getCollabPolicy: () => policyCache.getFeature("ide.collab"),
  });
  const app = next({ dev, dir, hostname, port });
  await app.prepare();
  const handle = app.getRequestHandler();
  const handleUpgrade = app.getUpgradeHandler();

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD });

  const server = http.createServer(async (req, res) => {
    const pathname = parsePathname(req.url);
    if (!pathname) {
      sendJson(res, 400, { error: "Bad request." });
      return;
    }

    // Serve cached public IDE policy snapshot (same-origin fallback when Arena is restarting)
    if (pathname === "/api/policy" && req.method === "GET") {
      sendJson(res, 200, {
        ...policyCache.getStatus(),
        fallbackRunAvailable: Boolean(fallbackRunUrl),
      });
      return;
    }

    // Optional same-origin fallback runner proxy (enabled when runtime IDE_FALLBACK_RUN_URL is set).
    if (pathname === "/api/run-fallback" && req.method === "POST") {
      if (!fallbackRunUrl) {
        sendJson(res, 503, { ok: false, error: "No backup runner is configured on this IDE server." });
        return;
      }
      const runGate = policyCache.getFeature("ide.public_run");
      if (!runGate.visible) {
        sendJson(res, 503, {
          ok: false,
          error: runGate.message || "Code execution is temporarily paused by admins.",
        });
        return;
      }
      if (!checkFallbackRunRateLimit(clientIp(req))) {
        sendJson(res, 429, { ok: false, error: "Too many runs on the backup runner. Please wait a minute." });
        return;
      }
      let rawBody;
      try {
        rawBody = await readJsonBody(req, MAX_FALLBACK_RUN_BYTES);
      } catch (err) {
        sendJson(res, err?.status || 400, { ok: false, error: err?.message || "Invalid request body." });
        return;
      }
      const validated = validateFallbackRunPayload(rawBody);
      if (!validated.ok) {
        sendJson(res, 400, { ok: false, error: validated.error });
        return;
      }
      await proxyFallbackRun({
        res,
        fallbackRunUrl,
        payload: validated.payload,
        timeoutMs: FALLBACK_RUN_TIMEOUT_MS,
        sendJson,
      });
      return;
    }

    // Create a new collaborative workspace
    if (pathname === "/api/rooms" && req.method === "POST") {
      const collabGate = policyCache.getFeature("ide.collab");
      if (!collabGate.visible) {
        sendJson(res, 503, {
          error: collabGate.message || "Collaborative rooms are temporarily disabled by admins.",
        });
        return;
      }
      if (!collabGate.canWrite) {
        sendJson(res, 403, {
          error: collabGate.message || "Collaborative rooms are currently read-only — creating new rooms is paused.",
        });
        return;
      }
      if (!checkCreateRateLimit(clientIp(req))) {
        sendJson(res, 429, { error: "Too many workspaces created. Please wait a minute." });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const created = await hub.createRoom(body);
        sendJson(res, 201, created);
      } catch (err) {
        const status = err?.status || 500;
        if (status >= 500) {
          void reportServerError(
            err instanceof Error ? err : { message: String(err) },
            { path: pathname, method: req.method || "POST" },
            { routerKind: "Custom Server", routePath: "/api/rooms", routeType: "route" },
          );
        }
        sendJson(res, status, { error: err?.message || "Could not create workspace." });
      }
      return;
    }

    // Fetch public room metadata (never leaks code or secrets)
    const roomMatch = pathname.match(/^\/api\/rooms\/([^/]+)$/);
    if (roomMatch && req.method === "GET") {
      const collabGate = policyCache.getFeature("ide.collab");
      if (!collabGate.visible) {
        sendJson(res, 503, {
          error: collabGate.message || "Collaborative rooms are temporarily disabled by admins.",
        });
        return;
      }
      const id = safeDecode(roomMatch[1]);
      if (!id || !isValidRoomId(id)) {
        sendJson(res, 404, { error: "Workspace not found." });
        return;
      }
      try {
        const info = await hub.getRoomPublicInfo(id);
        if (!info) {
          sendJson(res, 404, { error: "Workspace not found." });
          return;
        }
        sendJson(
          res,
          200,
          collabGate.readOnly
            ? { ...info, policyReadOnly: true, policyMessage: collabGate.message }
            : info,
        );
      } catch (err) {
        void reportServerError(
          err instanceof Error ? err : { message: String(err) },
          { path: "/api/rooms/[id]", method: req.method || "GET" },
          { routerKind: "Custom Server", routePath: "/api/rooms/[id]", routeType: "route" },
        );
        sendJson(res, 500, { error: "Could not load workspace info." });
      }
      return;
    }

    return handle(req, res);
  });

  server.on("upgrade", (req, socket, head) => {
    const pathname = parsePathname(req.url);
    if (!pathname) {
      socket.destroy();
      return;
    }
    const match = pathname.match(/^\/ws\/rooms\/([^/]+)$/);
    if (!match) {
      return handleUpgrade(req, socket, head);
    }
    const collabGate = policyCache.getFeature("ide.collab");
    if (!collabGate.visible) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    if (wss.clients.size >= MAX_TOTAL_WS_CLIENTS) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nRetry-After: 15\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const roomId = safeDecode(match[1]);
    if (!roomId) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      hub.handleConnection(ws, roomId, clientIp(req));
    });
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("[pxl-ide] shutting down, flushing rooms...");
    await hub.shutdown();
    await store.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 4000).unref();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  server.listen(port, hostname, () => {
    console.log(`[pxl-ide] listening on http://${hostname}:${port}`);
    // Non-blocking background warm-up so IDE boots cleanly even when Arena is offline.
    policyCache.warm();
  });
}

main().catch((err) => {
  console.error("[pxl-ide] fatal startup error:", err);
  process.exit(1);
});
