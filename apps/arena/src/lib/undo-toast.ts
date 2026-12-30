import "server-only";
import { cookies } from "next/headers";
import {
  parseUndoToastPayload,
  serializeUndoToastPayload,
  UNDO_TOAST_MAX_AGE_SECONDS,
  type UndoToastCookiePayload,
} from "@pxl/ui/undo-toast";
import { isArenaTrashKind, type ArenaTrashKind } from "./arena-trash";

export const ARENA_UNDO_TOAST_COOKIE = "pxl_arena_undo";

export type ArenaUndoToastPayload = UndoToastCookiePayload<ArenaTrashKind>;

/** Store a short-lived floating Undo toast payload in a cookie so it survives redirect/revalidatePath. */
export async function setArenaUndoToast(payload: Omit<ArenaUndoToastPayload, "ts">) {
  const jar = await cookies();
  jar.set(ARENA_UNDO_TOAST_COOKIE, serializeUndoToastPayload(payload), {
    httpOnly: false,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: UNDO_TOAST_MAX_AGE_SECONDS,
  });
}

/** Read the current floating Undo toast cookie (if valid). */
export async function readArenaUndoToast(): Promise<ArenaUndoToastPayload | null> {
  const jar = await cookies();
  return parseUndoToastPayload(jar.get(ARENA_UNDO_TOAST_COOKIE)?.value, isArenaTrashKind);
}
