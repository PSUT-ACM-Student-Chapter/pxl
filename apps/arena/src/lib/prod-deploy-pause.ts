import "server-only";
import { getKv, setKv } from "@/lib/kv";
import {
  normalizePauseReason,
  parseProdDeployPauseValue,
  PROD_DEPLOY_PAUSED_KV_KEY,
  type ProdDeployPauseState,
  serializeProdDeployPauseState,
} from "./prod-deploy-pause-core";

export { PROD_DEPLOY_PAUSED_KV_KEY, type ProdDeployPauseState };

export async function getProdDeployPauseState(): Promise<ProdDeployPauseState> {
  const raw = await getKv(PROD_DEPLOY_PAUSED_KV_KEY);
  return parseProdDeployPauseValue(raw);
}

export async function setProdDeployPauseState(input: {
  paused: boolean;
  updatedBy: string;
  reason?: string | null;
}): Promise<ProdDeployPauseState> {
  const next: ProdDeployPauseState = {
    paused: input.paused,
    updatedAt: new Date().toISOString(),
    updatedBy: input.updatedBy.trim().slice(0, 120) || null,
    reason: input.paused ? normalizePauseReason(input.reason) : null,
  };
  await setKv(PROD_DEPLOY_PAUSED_KV_KEY, serializeProdDeployPauseState(next));
  return next;
}
