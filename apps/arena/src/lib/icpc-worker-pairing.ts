import "server-only";
import { and, eq, like, lt } from "drizzle-orm";
import { db, kv } from "@/db";
import type { WorkerPool } from "./icpc-worker-policy";
import { mintWorkerJoinToken } from "./icpc-worker-scheduler";
import {
  formatPairingCode,
  generateSixDigitPairingCode,
  normalizePairingCode,
  pairingCodeKvKey,
  WORKER_PAIRING_KV_PREFIX,
  WORKER_PAIRING_TTL_MS,
  type WorkerPairingPayload,
} from "./icpc-worker-pairing-core";

export type CreatedWorkerPairingCode = {
  code: string;
  formattedCode: string;
  expiresAtIso: string;
  name: string;
  pool: WorkerPool;
  slots: number;
  scopedContestId: string | null;
};

/**
 * Generates a 5-minute, single-use 6-digit pairing code stored as an HMAC-SHA256 key in `kv`.
 * No bearer token is minted or persisted until the volunteer redeems the code from `pxl-worker` Local UI.
 */
export async function createWorkerPairingCode(params: {
  contestId: string | null;
  name: string;
  pool: WorkerPool;
  slots: number;
  createdBy: string | null;
}): Promise<CreatedWorkerPairingCode> {
  const cleanName = params.name.trim().slice(0, 64) || "PXL Worker";
  const cleanSlots = Math.max(1, Math.min(32, Math.round(params.slots || 2)));
  const now = new Date();
  const expiresAtIso = new Date(now.getTime() + WORKER_PAIRING_TTL_MS).toISOString();

  // Opportunistically sweep expired pairing rows (>5m old) so `kv` stays tiny.
  const staleCutoff = new Date(now.getTime() - WORKER_PAIRING_TTL_MS);
  await db
    .delete(kv)
    .where(and(like(kv.key, `${WORKER_PAIRING_KV_PREFIX}%`), lt(kv.updatedAt, staleCutoff)))
    .catch(() => {});

  const payload: WorkerPairingPayload = {
    name: cleanName,
    pool: params.pool,
    slots: cleanSlots,
    scopedContestId: params.contestId,
    createdBy: params.createdBy,
    expiresAtIso,
  };

  // Retry up to 4 times in the astronomically rare event of a 6-digit collision within 5 min.
  let code = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    const candidate = generateSixDigitPairingCode();
    const key = pairingCodeKvKey(candidate);
    const inserted = await db
      .insert(kv)
      .values({ key, value: JSON.stringify(payload), updatedAt: now })
      .onConflictDoNothing({ target: kv.key })
      .returning({ key: kv.key });
    if (inserted.length > 0) {
      code = candidate;
      break;
    }
  }
  if (!code) {
    throw new Error("Failed to allocate a unique pairing code. Please try again.");
  }

  return {
    code,
    formattedCode: formatPairingCode(code),
    expiresAtIso,
    name: cleanName,
    pool: params.pool,
    slots: cleanSlots,
    scopedContestId: params.contestId,
  };
}

export type RedeemedWorkerPairing =
  | {
      ok: true;
      token: string;
      nodeId: string;
      name: string;
      pool: WorkerPool;
      slots: number;
      scopedContestId: string | null;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Atomically redeems a 6-digit pairing code using `DELETE ... RETURNING` so concurrent
 * requests can never double-claim the same code, then mints a fresh worker join token.
 */
export async function redeemWorkerPairingCode(params: {
  code: string;
  overrideName?: string | null;
}): Promise<RedeemedWorkerPairing> {
  const cleanCode = normalizePairingCode(params.code);
  if (!cleanCode) {
    return { ok: false, error: "Enter a valid 6-digit pairing code." };
  }

  const key = pairingCodeKvKey(cleanCode);
  const [deleted] = await db
    .delete(kv)
    .where(eq(kv.key, key))
    .returning({ value: kv.value });

  if (!deleted) {
    return { ok: false, error: "Invalid, expired, or already-used pairing code." };
  }

  let payload: WorkerPairingPayload;
  try {
    payload = JSON.parse(deleted.value) as WorkerPairingPayload;
  } catch {
    return { ok: false, error: "Invalid pairing code payload." };
  }

  const expiresMs = Date.parse(payload.expiresAtIso);
  if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
    return { ok: false, error: "Pairing code has expired. Generate a fresh code in Arena Admin Studio." };
  }

  const finalName = params.overrideName?.trim().slice(0, 64) || payload.name || "PXL Worker";
  const minted = await mintWorkerJoinToken({
    contestId: payload.scopedContestId,
    name: finalName,
    pool: payload.pool,
    createdBy: payload.createdBy,
  });

  return {
    ok: true,
    token: minted.token,
    nodeId: minted.nodeId,
    name: minted.name,
    pool: minted.pool,
    slots: Math.max(1, Math.min(32, Math.round(payload.slots || 2))),
    scopedContestId: minted.scopedContestId,
  };
}
