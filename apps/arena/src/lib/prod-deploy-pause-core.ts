export const PROD_DEPLOY_PAUSED_KV_KEY = "system:prod_deploy_paused";
export const MAX_PAUSE_REASON_LEN = 120;

export type ProdDeployPauseState = {
  paused: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  reason: string | null;
};

export const DEFAULT_PROD_DEPLOY_PAUSE_STATE: ProdDeployPauseState = {
  paused: false,
  updatedAt: null,
  updatedBy: null,
  reason: null,
};

/** Normalize optional admin pause reason (strip control chars, trim, cap at 120 chars). */
export function normalizePauseReason(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, MAX_PAUSE_REASON_LEN);
}

/** Parse the `kv` value for `system:prod_deploy_paused` safely (fails open to unpaused on corrupt input). */
export function parseProdDeployPauseValue(raw: string | null | undefined): ProdDeployPauseState {
  if (!raw) return DEFAULT_PROD_DEPLOY_PAUSE_STATE;
  const trimmed = raw.trim();
  if (trimmed === "1" || trimmed === "true") {
    return { paused: true, updatedAt: null, updatedBy: null, reason: null };
  }
  if (trimmed === "0" || trimmed === "false") {
    return DEFAULT_PROD_DEPLOY_PAUSE_STATE;
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_PROD_DEPLOY_PAUSE_STATE;
    }
    const obj = parsed as Record<string, unknown>;
    const paused = obj.paused === true;
    const updatedAt =
      typeof obj.updatedAt === "string" && !Number.isNaN(Date.parse(obj.updatedAt))
        ? obj.updatedAt
        : null;
    const updatedBy =
      typeof obj.updatedBy === "string" && obj.updatedBy.trim().length > 0
        ? obj.updatedBy.trim().slice(0, 120)
        : null;
    const reason = paused ? normalizePauseReason(obj.reason) : null;
    return { paused, updatedAt, updatedBy, reason };
  } catch {
    return DEFAULT_PROD_DEPLOY_PAUSE_STATE;
  }
}

export function serializeProdDeployPauseState(state: ProdDeployPauseState): string {
  return JSON.stringify({
    paused: Boolean(state.paused),
    updatedAt: state.updatedAt,
    updatedBy: state.updatedBy,
    reason: state.paused ? normalizePauseReason(state.reason) : null,
  });
}
