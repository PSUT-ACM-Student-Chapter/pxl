import "server-only";
import { cookies } from "next/headers";
import {
  parseUndoToastPayload,
  serializeUndoToastPayload,
  UNDO_TOAST_MAX_AGE_SECONDS,
  type UndoToastCookiePayload,
} from "@pxl/ui/undo-toast";
import { isReviewsTrashKind, type ReviewsTrashKind } from "./trash";

export const UNDO_TOAST_COOKIE = "pxl_reviews_undo";

export type UndoToastPayload = UndoToastCookiePayload<ReviewsTrashKind>;

/** Store a short-lived floating Undo toast payload in a cookie so it survives redirect/revalidatePath. */
export async function setUndoToast(payload: Omit<UndoToastPayload, "ts">) {
  const jar = await cookies();
  jar.set(UNDO_TOAST_COOKIE, serializeUndoToastPayload(payload), {
    httpOnly: false,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: UNDO_TOAST_MAX_AGE_SECONDS,
  });
}

/** Read the current Undo toast cookie (if valid and fresh). */
export async function readUndoToast(): Promise<UndoToastPayload | null> {
  const jar = await cookies();
  return parseUndoToastPayload(jar.get(UNDO_TOAST_COOKIE)?.value, isReviewsTrashKind);
}
