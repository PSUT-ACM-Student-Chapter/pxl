import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db, pushSubscriptions } from "@/db";

// Zero-dependency Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID ES256).
// Works with Chrome/Android, Firefox, Edge, and iOS 16.4+ Home Screen PWAs.

export type WebPushPayload = {
  title: string;
  body: string;
  url?: string | null;
  tag?: string;
};

export type PushSubKeys = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

const PUSH_CONCURRENCY = 10;
const RECORD_SIZE = 4096;

function b64url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString("base64url");
}

function fromB64url(str: string): Buffer {
  return Buffer.from(str, "base64url");
}

export function vapidPublicKey(): string | null {
  const k = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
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

/** Build an RFC 8292 VAPID ES256 JWT for the push endpoint's origin. */
export function signVapidJwt(
  endpoint: string,
  publicKeyB64: string,
  privateKeyB64: string,
  subject = vapidSubject(),
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const pub = fromB64url(publicKeyB64);
  if (pub.length !== 65 || pub[0] !== 0x04) {
    throw new Error("Invalid VAPID public key (expected 65-byte uncompressed P-256 point)");
  }
  const x = b64url(pub.subarray(1, 33));
  const y = b64url(pub.subarray(33, 65));
  const key = createPrivateKey({
    key: { kty: "EC", crv: "P-256", x, y, d: privateKeyB64 },
    format: "jwk",
  });

  const aud = new URL(endpoint).origin;
  const header = b64url(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64url(Buffer.from(JSON.stringify({ aud, exp: nowSec + 12 * 3600, sub: subject })));
  const unsigned = `${header}.${payload}`;
  const sig = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `${unsigned}.${b64url(sig)}`;
}

/** Encrypt a UTF-8 push payload per RFC 8291 (`Content-Encoding: aes128gcm`). */
export function encryptWebPushPayload(plaintext: Buffer, p256dhB64: string, authB64: string): Buffer {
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
): Promise<"ok" | "gone" | "failed"> {
  try {
    const body = encryptWebPushPayload(payloadBuf, sub.p256dh, sub.auth);
    const jwt = signVapidJwt(sub.endpoint, pubKey, privKey);
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Encoding": "aes128gcm",
        TTL: "86400",
        Urgency: "normal",
        Authorization: `vapid t=${jwt}, k=${pubKey}`,
      },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(8000),
    });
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
export async function sendWebPushToUsers(userIds: string[], payload: WebPushPayload): Promise<{ sent: number; failed: number }> {
  const pubKey = vapidPublicKey();
  const privKey = vapidPrivateKey();
  if (!pubKey || !privKey || !userIds.length) return { sent: 0, failed: 0 };

  try {
    const subs = await db
      .select({
        id: pushSubscriptions.id,
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
      })
      .from(pushSubscriptions)
      .where(inArray(pushSubscriptions.userId, userIds));

    if (!subs.length) return { sent: 0, failed: 0 };

    const bodyJson = Buffer.from(
      JSON.stringify({
        title: payload.title.slice(0, 120),
        body: payload.body.slice(0, 300),
        url: payload.url && payload.url.startsWith("/") ? payload.url : "/notifications",
        tag: payload.tag ?? "pxl-arena",
      }),
    );

    let sent = 0;
    let failed = 0;
    const goneIds: string[] = [];

    for (let i = 0; i < subs.length; i += PUSH_CONCURRENCY) {
      const chunk = subs.slice(i, i + PUSH_CONCURRENCY);
      const results = await Promise.all(chunk.map(async (s) => ({ id: s.id, status: await sendOne(s, bodyJson, pubKey, privKey) })));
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
