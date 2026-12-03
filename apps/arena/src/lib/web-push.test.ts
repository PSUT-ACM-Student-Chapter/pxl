import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { test } from "node:test";
import { encryptWebPushPayload, isAllowedPushEndpoint, normalizePushKey, safePushUrl, signVapidJwt } from "./web-push";

test("isAllowedPushEndpoint allows known Web Push providers and blocks SSRF targets", () => {
  assert.equal(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"), true);
  assert.equal(isAllowedPushEndpoint("https://jmt17.google.com/fcm/send/abc"), true);
  assert.equal(isAllowedPushEndpoint("https://web.push.apple.com/QABCD123"), true);
  assert.equal(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/xyz"), true);
  assert.equal(isAllowedPushEndpoint("https://wns2-bl2p.notify.windows.com/?token=123"), true);
  assert.equal(isAllowedPushEndpoint("https://push.samsungosp.com/v1/send/xyz"), true);
  assert.equal(isAllowedPushEndpoint("https://push-api.cloud.huawei.com/v1/send/xyz"), true);

  assert.equal(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc"), false);
  assert.equal(isAllowedPushEndpoint("https://127.0.0.1/admin"), false);
  assert.equal(isAllowedPushEndpoint("https://169.254.169.254/latest/meta-data"), false);
  assert.equal(isAllowedPushEndpoint("https://evil.com/fcm.googleapis.com"), false);
  assert.equal(isAllowedPushEndpoint("https://fcm.googleapis.com:8443/send"), false);
});

test("normalizePushKey accepts standard base64 with padding and unpadded base64url", () => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const pub = ecdh.getPublicKey();
  const auth = randomBytes(16);

  // Chrome/Edge/Safari emit standard base64 (+, /, =)
  const pubStd = pub.toString("base64");
  const authStd = auth.toString("base64");
  assert.equal(normalizePushKey(pubStd, 65, true), pub.toString("base64url"));
  assert.equal(normalizePushKey(authStd, 16), auth.toString("base64url"));

  // Firefox emits unpadded base64url
  assert.equal(normalizePushKey(pub.toString("base64url"), 65, true), pub.toString("base64url"));
  assert.equal(normalizePushKey(auth.toString("base64url"), 16), auth.toString("base64url"));

  // Invalid inputs
  assert.equal(normalizePushKey("not valid!", 16), null);
  assert.equal(normalizePushKey(randomBytes(15).toString("base64"), 16), null);
  assert.equal(normalizePushKey(Buffer.concat([Buffer.from([0x02]), randomBytes(64)]).toString("base64"), 65, true), null);
});

test("safePushUrl rejects protocol-relative and external URLs", () => {
  assert.equal(safePushUrl("/duels/123"), "/duels/123");
  assert.equal(safePushUrl("//evil.com/phish"), "/notifications");
  assert.equal(safePushUrl("https://evil.com"), "/notifications");
  assert.equal(safePushUrl(null), "/notifications");
});

test("signVapidJwt produces a valid ES256 JWT verifiable with the VAPID public key", () => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const pubB64 = ecdh.getPublicKey().toString("base64url");
  const privB64 = ecdh.getPrivateKey().toString("base64url");

  const jwt = signVapidJwt("https://fcm.googleapis.com/fcm/send/abc123", pubB64, privB64, "mailto:acm@psut.edu.jo", 1_700_000_000);
  const [h, p, s] = jwt.split(".");
  assert.ok(h && p && s);

  const header = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
  const payload = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  assert.equal(header.alg, "ES256");
  assert.equal(payload.aud, "https://fcm.googleapis.com");
  assert.equal(payload.exp, 1_700_000_000 + 12 * 3600);
  assert.equal(payload.sub, "mailto:acm@psut.edu.jo");

  const pub = Buffer.from(pubB64, "base64url");
  const verifyKey = createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: pub.subarray(1, 33).toString("base64url"),
      y: pub.subarray(33, 65).toString("base64url"),
    },
    format: "jwk",
  });
  const ok = verify("sha256", Buffer.from(`${h}.${p}`), { key: verifyKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
  assert.equal(ok, true);
});

test("encryptWebPushPayload round-trips cleanly under RFC 8291 aes128gcm", () => {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const uaPublic = ua.getPublicKey();
  const authSecret = randomBytes(16);

  const original = JSON.stringify({ title: "Duel challenge!", body: "tourist challenged you on 1800D", url: "/duels" });
  const encrypted = encryptWebPushPayload(Buffer.from(original), uaPublic.toString("base64url"), authSecret.toString("base64url"));

  // Parse RFC 8291 header: salt (16) || rs (4) || idlen (1) || asPublic (65) || ciphertext+tag
  const salt = encrypted.subarray(0, 16);
  const rs = encrypted.readUInt32BE(16);
  const idlen = encrypted.readUInt8(20);
  assert.equal(rs, 4096);
  assert.equal(idlen, 65);
  const asPublic = encrypted.subarray(21, 21 + idlen);
  const body = encrypted.subarray(21 + idlen);
  const ciphertext = body.subarray(0, body.length - 16);
  const authTag = body.subarray(body.length - 16);

  const ecdhSecret = ua.computeSecret(asPublic);
  const ikm = Buffer.from(hkdfSync("sha256", ecdhSecret, authSecret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));

  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  assert.equal(decrypted[decrypted.length - 1], 0x02);
  assert.equal(decrypted.subarray(0, decrypted.length - 1).toString("utf8"), original);
});
