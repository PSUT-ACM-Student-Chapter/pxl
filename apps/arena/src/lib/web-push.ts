import { createCipheriv, createECDH, createPrivateKey, hkdfSync, type KeyObject, randomBytes, sign } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db, pushSubscriptions } from "@/db";

// Zero-dependency Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID ES256).
// Works with Chrome/Android, Firefox, Edge, and iOS 16.4+ Home Screen PWAs.

export type WebPushPayload = {
  title: string;
  body: string;
  url?: string | null;
  tag?: string;
  requireInteraction?: boolean;
};

export type PushSubKeys = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

const PUSH_CONCURRENCY = 10;
const RECORD_SIZE = 4096;
const MAX_PLAINTEXT_BYTES = RECORD_SIZE - 17;

/** Allowlisted Web Push provider host suffixes to prevent SSRF via arbitrary endpoints. */
const ALLOWED_PUSH_HOSTS = [
  // Chrome / Chromium / Android / Brave / Vivaldi / Arc (FCM)
  "fcm.googleapis.com",
  "jmt17.google.com",
  "android.googleapis.com",
  "permanent-fcm.googleapis.com",
  // Firefox (desktop & Android)
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  // Microsoft Edge (WNS)
  "notify.windows.com",
  // Apple Safari (macOS & iOS/iPadOS Home Screen PWAs)
  "push.apple.com",
  "webpush.apple.com",
  // Opera, Samsung Internet, Huawei Browser, Yandex
  "push.api.opera.com",
  "push.samsungosp.com",
  "push-api.cloud.huawei.com",
  "push.hicloud.com",
  "push.yandex.ru",
] as const;

const BASE64_ANY_RE = /^[A-Za-z0-9+/_-]+={0,2}$/;

/**
 * Validate and normalize a browser PushSubscription key (`p256dh` or `auth`)
 * to unpadded base64url. Chrome, Edge, and Safari `PushSubscription.toJSON()`
 * emit standard base64 (`+`, `/`, `=` padding), while Firefox emits unpadded
 * base64url.
 */
export function normalizePushKey(
  raw: unknown,
  expectedBytes: number,
  requireUncompressedPoint = false,
): string | null {
  if (typeof raw !== "string" || raw.length > 256 || !BASE64_ANY_RE.test(raw)) return null;
  try {
    const normalized = raw.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const buf = Buffer.from(normalized, "base64url");
    if (buf.length !== expectedBytes) return null;
    if (requireUncompressedPoint && buf[0] !== 0x04) return null;
    return normalized;
  } catch {
    return null;
  }
}

export function isAllowedPushEndpoint(raw: string): boolean {
  if (!raw || raw.length > 2048) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.port) return false;
    const host = u.hostname.toLowerCase();
    return ALLOWED_PUSH_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

export function safePushUrl(url?: string | null): string {
  if (!url || !url.startsWith("/") || url.startsWith("//")) return "/notifications";
  return url.slice(0, 500);
}

function b64url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString("base64url");
}

function fromB64url(str: string): Buffer {
  return Buffer.from(str, "base64url");
}

export function vapidPublicKey(): string | null {
  // Dynamic key lookup prevents Next.js from statically inlining NEXT_PUBLIC_* as undefined at Docker build time.
  const publicKeyVar = "NEXT_PUBLIC_VAPID_PUBLIC_KEY";
  const k = (process.env.VAPID_PUBLIC_KEY || process.env[publicKeyVar])?.trim();
  return k || null;
}

function vapidPrivateKey(): string | null {
  const k = process.env.VAPID_PRIVATE_KEY?.trim();
  return k || null;
}

function vapidSubject(): string {
  return process.env.VAPID_SUBJECT?.trim() || "mailto:acm@psut.edu.jo";
}

/** True when VAPID keys are configured on this server. */
export function pushConfigured(): boolean {
  return Boolean(vapidPublicKey() && vapidPrivateKey());
}

function buildVapidKeyObject(publicKeyB64: string, privateKeyB64: string): KeyObject {
  const pub = fromB64url(publicKeyB64);
  if (pub.length !== 65 || pub[0] !== 0x04) {
    throw new Error("Invalid VAPID public key (expected 65-byte uncompressed P-256 point)");
  }
  const x = b64url(pub.subarray(1, 33));
  const y = b64url(pub.subarray(33, 65));
  return createPrivateKey({
    key: { kty: "EC", crv: "P-256", x, y, d: privateKeyB64 },
    format: "jwk",
  });
}

/** Build an RFC 8292 VAPID ES256 JWT for the push endpoint's origin. */
export function signVapidJwt(
  endpoint: string,
  publicKeyB64: string,
  privateKeyB64: string,
  subject = vapidSubject(),
  nowSec = Math.floor(Date.now() / 1000),
  keyObj?: KeyObject,
): string {
  const key = keyObj ?? buildVapidKeyObject(publicKeyB64, privateKeyB64);
  const aud = new URL(endpoint).origin;
  const header = b64url(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64url(Buffer.from(JSON.stringify({ aud, exp: nowSec + 12 * 3600, sub: subject })));
  const unsigned = `${header}.${payload}`;
  const sig = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `${unsigned}.${b64url(sig)}`;
}

/** Encrypt a UTF-8 push payload per RFC 8291 (`Content-Encoding: aes128gcm`). */
export function encryptWebPushPayload(plaintext: Buffer, p256dhB64: string, authB64: string): Buffer {
  if (plaintext.length > MAX_PLAINTEXT_BYTES) {
    throw new Error(`Push payload too large (${plaintext.length} bytes > ${MAX_PLAINTEXT_BYTES})`);
  }
  const uaPublic = fromB64url(p256dhB64);
  const authSecret = fromB64url(authB64);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error("Invalid subscriber p256dh key");
  }
  if (authSecret.length !== 16) {
    throw new Error("Invalid subscriber auth secret");
  }

  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);

  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", ecdhSecret, authSecret, keyInfo, 32));

  const salt = randomBytes(16);
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));

  // Delimiter 0x02 marks the final record in RFC 8188 / RFC 8291.
  const padded = Buffer.concat([plaintext, Buffer.from([0x02])]);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(16 + 4 + 1 + asPublic.length);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  asPublic.copy(header, 21);

  return Buffer.concat([header, ciphertext]);
}

async function sendOne(
  sub: PushSubKeys,
  payloadBuf: Buffer,
  pubKey: string,
  privKey: string,
  keyObj: KeyObject,
  urgent: boolean,
): Promise<"ok" | "gone" | "failed"> {
  if (!isAllowedPushEndpoint(sub.endpoint)) return "gone";
  try {
    const body = encryptWebPushPayload(payloadBuf, sub.p256dh, sub.auth);
    const jwt = signVapidJwt(sub.endpoint, pubKey, privKey, vapidSubject(), Math.floor(Date.now() / 1000), keyObj);
    const res = await fetch(sub.endpoint, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Encoding": "aes128gcm",
        TTL: urgent ? "3600" : "86400",
        Urgency: urgent ? "high" : "normal",
        Authorization: `vapid t=${jwt}, k=${pubKey}`,
      },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(8000),
    });
    await res.body?.cancel().catch(() => {});
    if (res.status >= 200 && res.status < 300) return "ok";
    if (res.status === 404 || res.status === 410) return "gone";
    return "failed";
  } catch {
    return "failed";
  }
}

/**
 * Push a notification to every subscribed device for `userIds`.
 * Automatically prunes expired (404/410) subscriptions. Never throws.
 */
export async function sendWebPushToUsers(
  userIds: string[],
  payload: WebPushPayload & { notificationIdsByUser?: ReadonlyMap<string, string> },
): Promise<{ sent: number; failed: number }> {
  const pubKey = vapidPublicKey();
  const privKey = vapidPrivateKey();
  if (!pubKey || !privKey || !userIds.length) return { sent: 0, failed: 0 };

  try {
    const subs = await db
      .select({
        id: pushSubscriptions.id,
        userId: pushSubscriptions.userId,
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
      })
      .from(pushSubscriptions)
      .where(inArray(pushSubscriptions.userId, userIds));

    if (!subs.length) return { sent: 0, failed: 0 };

    const keyObj = buildVapidKeyObject(pubKey, privKey);
    const urgent = Boolean(payload.requireInteraction);
    const basePayload = {
      title: payload.title.slice(0, 120),
      body: payload.body.slice(0, 300),
      url: safePushUrl(payload.url),
      tag: (payload.tag ?? "pxl-arena").slice(0, 64),
      ...(urgent ? { requireInteraction: true } : {}),
    };
    const defaultBodyJson = Buffer.from(JSON.stringify(basePayload));
    const bodyByUserId = new Map<string, Buffer>();
    const payloadForUser = (userId: string): Buffer => {
      const notificationId = payload.notificationIdsByUser?.get(userId);
      if (!notificationId) return defaultBodyJson;
      let buf = bodyByUserId.get(userId);
      if (!buf) {
        buf = Buffer.from(JSON.stringify({ ...basePayload, notificationId }));
        bodyByUserId.set(userId, buf);
      }
      return buf;
    };

    let sent = 0;
    let failed = 0;
    const goneIds: string[] = [];

    for (let i = 0; i < subs.length; i += PUSH_CONCURRENCY) {
      const chunk = subs.slice(i, i + PUSH_CONCURRENCY);
      const results = await Promise.all(
        chunk.map(async (s) => ({
          id: s.id,
          status: await sendOne(s, payloadForUser(s.userId), pubKey, privKey, keyObj, urgent),
        })),
      );
      for (const r of results) {
        if (r.status === "ok") sent++;
        else if (r.status === "gone") goneIds.push(r.id);
        else failed++;
      }
    }

    if (goneIds.length) {
      await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, goneIds));
    }

    return { sent, failed };
  } catch {
    return { sent: 0, failed: 0 };
  }
}
