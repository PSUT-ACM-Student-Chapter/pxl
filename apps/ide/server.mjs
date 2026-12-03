import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import next from "next";
import { WebSocketServer } from "ws";
import { createRoomHub, isValidRoomId } from "./server/rooms.mjs";
import { createRoomStore } from "./server/store.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "0.0.0.0";
const port = Number(process.env.PORT) || 3000;
const MAX_JSON_BYTES = 512 * 1024;
const MAX_WS_PAYLOAD = 128 * 1024;
const CREATE_WINDOW_MS = 60_000;
const CREATE_MAX_PER_WINDOW = 10;

const createLimits = new Map();
function checkCreateRateLimit(ip) {
  const now = Date.now();
  if (createLimits.size > 1000) {
    for (const [k, v] of createLimits) {
      if (now > v.resetAt) createLimits.delete(k);
    }
  }
  const rec = createLimits.get(ip);
  if (!rec || now > rec.resetAt) {
    createLimits.set(ip, { count: 1, resetAt: now + CREATE_WINDOW_MS });
    return true;
  }
  if (rec.count >= CREATE_MAX_PER_WINDOW) return false;
  rec.count++;
  return true;
}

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

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_JSON_BYTES) {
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
  const cf = req.headers["cf-connecting-ip"];
  if (typeof cf === "string" && cf.trim()) return cf.trim();
  const real = req.headers["x-real-ip"];
  if (typeof real === "string" && real.trim()) return real.trim();
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return req.socket?.remoteAddress || "unknown";
}

async function main() {
  const store = createRoomStore();
  await store.init();
  console.log(`[pxl-ide] room store ready (${store.kind})`);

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

  const hub = createRoomHub(store);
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

    // Create a new collaborative workspace
    if (pathname === "/api/rooms" && req.method === "POST") {
      if (!checkCreateRateLimit(clientIp(req))) {
        sendJson(res, 429, { error: "Too many workspaces created. Please wait a minute." });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const created = await hub.createRoom(body);
        sendJson(res, 201, created);
      } catch (err) {
        sendJson(res, err?.status || 500, { error: err?.message || "Could not create workspace." });
      }
      return;
    }

    // Fetch public room metadata (never leaks code or secrets)
    const roomMatch = pathname.match(/^\/api\/rooms\/([^/]+)$/);
    if (roomMatch && req.method === "GET") {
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
        sendJson(res, 200, info);
      } catch {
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
  });
}

main().catch((err) => {
  console.error("[pxl-ide] fatal startup error:", err);
  process.exit(1);
});
