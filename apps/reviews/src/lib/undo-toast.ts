import "server-only";
import { cookies } from "next/headers";
import { isReviewsTrashKind, type ReviewsTrashKind } from "./trash";

export const UNDO_TOAST_COOKIE = "pxl_reviews_undo";

export type UndoToastPayload = {
  message: string;
  kind?: ReviewsTrashKind;
  id?: string;
  ts: number;
};

/** Store a short-lived floating Undo toast payload in a cookie so it survives redirect/revalidatePath. */
export async function setUndoToast(payload: Omit<UndoToastPayload, "ts">) {
  const jar = await cookies();
  const data: UndoToastPayload = {
    message: payload.message.slice(0, 180),
    ...(payload.kind && payload.id ? { kind: payload.kind, id: payload.id } : {}),
    ts: Date.now(),
  };
  jar.set(UNDO_TOAST_COOKIE, JSON.stringify(data), {
    httpOnly: false,
    sameSite: "lax",
    path: "/",
    maxAge: 30,
  });
}

/** Read the current Undo toast cookie (if valid and fresh). */
export async function readUndoToast(): Promise<UndoToastPayload | null> {
  const jar = await cookies();
  const raw = jar.get(UNDO_TOAST_COOKIE)?.value;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.message !== "string" || !parsed.message.trim() || typeof parsed.ts !== "number") return null;
    const kind = isReviewsTrashKind(parsed.kind) ? parsed.kind : undefined;
    const id = typeof parsed.id === "string" && parsed.id ? parsed.id : undefined;
    return { message: parsed.message, ...(kind && id ? { kind, id } : {}), ts: parsed.ts };
  } catch {
    return null;
  }
}
