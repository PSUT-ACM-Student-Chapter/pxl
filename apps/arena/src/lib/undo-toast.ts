import "server-only";
import { cookies } from "next/headers";
import { isArenaTrashKind, type ArenaTrashKind } from "./arena-trash";

export const ARENA_UNDO_TOAST_COOKIE = "pxl_arena_undo";

export type ArenaUndoToastPayload = {
  message: string;
  kind?: ArenaTrashKind;
  id?: string;
  ts: number;
};

/** Store a short-lived floating Undo toast payload in a cookie so it survives redirect/revalidatePath. */
export async function setArenaUndoToast(payload: Omit<ArenaUndoToastPayload, "ts">) {
  const jar = await cookies();
  const data: ArenaUndoToastPayload = {
    message: payload.message.slice(0, 180),
    ...(payload.kind && payload.id ? { kind: payload.kind, id: payload.id } : {}),
    ts: Date.now(),
  };
  jar.set(ARENA_UNDO_TOAST_COOKIE, JSON.stringify(data), {
    httpOnly: false,
    sameSite: "lax",
    path: "/",
    maxAge: 30,
  });
}

/** Read the current floating Undo toast cookie (if valid). */
export async function readArenaUndoToast(): Promise<ArenaUndoToastPayload | null> {
  const jar = await cookies();
  const raw = jar.get(ARENA_UNDO_TOAST_COOKIE)?.value;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.message !== "string" || !parsed.message.trim() || typeof parsed.ts !== "number") return null;
    const kind = isArenaTrashKind(parsed.kind) ? parsed.kind : undefined;
    const id = typeof parsed.id === "string" && parsed.id ? parsed.id : undefined;
    return { message: parsed.message, ...(kind && id ? { kind, id } : {}), ts: parsed.ts };
  } catch {
    return null;
  }
}
