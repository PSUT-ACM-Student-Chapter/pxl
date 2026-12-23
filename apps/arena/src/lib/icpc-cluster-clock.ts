import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
} from "node:crypto";

// ---------------------------------------------------------------------------
// Crockford Base32 ULID generator (lexicographically sortable, crypto-random)
// ---------------------------------------------------------------------------

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

let lastUlidTime = 0;
let lastUlidRandom = new Uint8Array(10);

function encodeTime48(ms: number): string {
  let n = Math.max(0, Math.floor(ms));
  const out = new Array<string>(10);
  for (let i = 9; i >= 0; i--) {
    out[i] = CROCKFORD[n % 32]!;
    n = Math.floor(n / 32);
  }
  return out.join("");
}

function encodeRandom80(bytes: Uint8Array): string {
  // 80 bits -> 16 Crockford base32 characters (5 bits each).
  let bits = 0;
  let value = 0;
  let out = "";
  for (let i = 0; i < 10; i++) {
    value = (value << 8) | bytes[i]!;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD[(value >>> bits) & 31]!;
    }
  }
  return out;
}

function incrementBytes80(bytes: Uint8Array): boolean {
  for (let i = 9; i >= 0; i--) {
    if (bytes[i]! < 255) {
      bytes[i] = bytes[i]! + 1;
      return true;
    }
    bytes[i] = 0;
  }
  return false;
}

/** Generate a monotonically increasing, lexicographically sortable 26-char ULID. */
export function newUlid(nowMs = Date.now()): string {
  const ts = Math.max(0, Math.floor(nowMs));
  if (ts <= lastUlidTime) {
    const next = new Uint8Array(lastUlidRandom);
    if (incrementBytes80(next)) {
      lastUlidRandom = next;
      return encodeTime48(lastUlidTime) + encodeRandom80(lastUlidRandom);
    }
    lastUlidTime += 1;
  } else {
    lastUlidTime = ts;
  }
  lastUlidRandom = new Uint8Array(randomBytes(10));
  return encodeTime48(lastUlidTime) + encodeRandom80(lastUlidRandom);
}

export function isValidUlid(value: string): boolean {
  return ULID_RE.test(value);
}

// ---------------------------------------------------------------------------
// Hybrid Logical Clock (HLC): causal ordering immune to lab/VPS clock skew
// Format: "<13-digit-ms>:<4-hex-counter>:<nodeId>"
// ---------------------------------------------------------------------------

export type HlcTimestamp = {
  wallMs: number;
  counter: number;
  nodeId: string;
};

const MAX_HLC_DRIFT_MS = 60_000;
const MAX_HLC_COUNTER = 0xffff;
const SAFE_NODE_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;

export function formatHlc(hlc: HlcTimestamp): string {
  const wall = Math.max(0, Math.floor(hlc.wallMs)).toString().padStart(13, "0");
  const cnt = Math.max(0, Math.min(MAX_HLC_COUNTER, Math.floor(hlc.counter)))
    .toString(16)
    .padStart(4, "0");
  const safeNode = SAFE_NODE_ID_RE.test(hlc.nodeId) ? hlc.nodeId : "node";
  return `${wall}:${cnt}:${safeNode}`;
}

export function parseHlc(raw: string | null | undefined): HlcTimestamp | null {
  if (!raw) return null;
  const parts = raw.split(":");
  if (parts.length !== 3) return null;
  const wallMs = Number(parts[0]);
  const counter = Number.parseInt(parts[1]!, 16);
  const nodeId = parts[2]!;
  if (!Number.isFinite(wallMs) || wallMs < 0) return null;
  if (!Number.isInteger(counter) || counter < 0 || counter > MAX_HLC_COUNTER) return null;
  if (!SAFE_NODE_ID_RE.test(nodeId)) return null;
  return { wallMs, counter, nodeId };
}

export function compareHlc(a: string, b: string): number {
  const pa = parseHlc(a);
  const pb = parseHlc(b);
  if (!pa || !pb) return a < b ? -1 : a > b ? 1 : 0;
  if (pa.wallMs !== pb.wallMs) return pa.wallMs - pb.wallMs;
  if (pa.counter !== pb.counter) return pa.counter - pb.counter;
  return pa.nodeId < pb.nodeId ? -1 : pa.nodeId > pb.nodeId ? 1 : 0;
}

export function hlcTick(prev: HlcTimestamp | null, nodeId: string, nowMs = Date.now()): HlcTimestamp {
  const physical = Math.max(0, Math.floor(nowMs));
  if (!prev || physical > prev.wallMs) {
    return { wallMs: physical, counter: 0, nodeId };
  }
  const counter = prev.counter < MAX_HLC_COUNTER ? prev.counter + 1 : 0;
  const wallMs = counter === 0 ? prev.wallMs + 1 : prev.wallMs;
  return { wallMs, counter, nodeId };
}

export function hlcReceive(
  local: HlcTimestamp | null,
  remote: HlcTimestamp,
  nodeId: string,
  nowMs = Date.now(),
): HlcTimestamp {
  const physical = Math.max(0, Math.floor(nowMs));
  // Clamp wild future clocks so a misconfigured lab PC cannot push the cluster clock years ahead.
  const clampedRemoteWall = Math.min(remote.wallMs, physical + MAX_HLC_DRIFT_MS);
  const localWall = local?.wallMs ?? 0;
  const maxWall = Math.max(physical, localWall, clampedRemoteWall);

  let counter = 0;
  if (maxWall === localWall && maxWall === clampedRemoteWall) {
    counter = Math.max(local?.counter ?? 0, remote.counter) + 1;
  } else if (maxWall === localWall) {
    counter = (local?.counter ?? 0) + 1;
  } else if (maxWall === clampedRemoteWall) {
    counter = remote.counter + 1;
  }
  if (counter > MAX_HLC_COUNTER) {
    return { wallMs: maxWall + 1, counter: 0, nodeId };
  }
  return { wallMs: maxWall, counter, nodeId };
}

// ---------------------------------------------------------------------------
// Ed25519 node signing & token hashing (zero external dependencies)
// ---------------------------------------------------------------------------

export function generateNodeKeypair(): { publicKeyPem: string; privateKeyPem: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

export function signEd25519(payload: string | Uint8Array, privateKeyPem: string): string {
  const key = createPrivateKey(privateKeyPem);
  const data = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload);
  return sign(null, data, key).toString("base64url");
}

export function verifyEd25519(
  payload: string | Uint8Array,
  signatureBase64Url: string,
  publicKeyPem: string,
): boolean {
  try {
    const key = createPublicKey(publicKeyPem);
    const data = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload);
    const sig = Buffer.from(signatureBase64Url, "base64url");
    if (sig.length !== 64) return false;
    return verify(null, data, key, sig);
  } catch {
    return false;
  }
}

export function mintNodeToken(): { token: string; tokenHash: string } {
  const token = `pxln_${randomBytes(32).toString("base64url")}`;
  return { token, tokenHash: hashNodeToken(token) };
}

export function hashNodeToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function verifyNodeTokenHash(token: string, expectedHashHex: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(expectedHashHex)) return false;
  const actual = Buffer.from(hashNodeToken(token), "hex");
  const expected = Buffer.from(expectedHashHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
