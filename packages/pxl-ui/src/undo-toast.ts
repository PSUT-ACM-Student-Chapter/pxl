export const UNDO_TOAST_MAX_AGE_SECONDS = 30;

export type UndoToastCookiePayload<TKind extends string = string> = {
  message: string;
  kind?: TKind;
  id?: string;
  ts: number;
};

/** Serialize a short-lived floating Undo toast cookie payload (capped to 180 chars). */
export function serializeUndoToastPayload<TKind extends string = string>(
  payload: Omit<UndoToastCookiePayload<TKind>, "ts">,
  nowMs: number = Date.now(),
): string {
  const data: UndoToastCookiePayload<TKind> = {
    message: payload.message.slice(0, 180),
    ...(payload.kind && payload.id ? { kind: payload.kind, id: payload.id } : {}),
    ts: nowMs,
  };
  return JSON.stringify(data);
}

/** Parse and validate an Undo toast cookie payload string. */
export function parseUndoToastPayload<TKind extends string = string>(
  raw: string | undefined,
  isValidKind?: (kind: unknown) => kind is TKind,
): UndoToastCookiePayload<TKind> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      typeof parsed.message !== "string" ||
      !parsed.message.trim() ||
      typeof parsed.ts !== "number"
    ) {
      return null;
    }
    const kind = isValidKind
      ? isValidKind(parsed.kind)
        ? parsed.kind
        : undefined
      : typeof parsed.kind === "string" && parsed.kind
        ? (parsed.kind as TKind)
        : undefined;
    const id = typeof parsed.id === "string" && parsed.id ? parsed.id : undefined;
    return {
      message: parsed.message,
      ...(kind && id ? { kind, id } : {}),
      ts: parsed.ts,
    };
  } catch {
    return null;
  }
}
