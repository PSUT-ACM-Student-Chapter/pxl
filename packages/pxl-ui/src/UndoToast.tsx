"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { parseUndoToastPayload, type UndoToastCookiePayload } from "./undo-toast";

export type UndoToastInput = {
  message: string;
  undoLabel?: string;
  trashHref?: string;
  durationMs?: number;
  onUndo?: () => Promise<void> | void;
};

type ToastItem = UndoToastInput & { id: number };
type Listener = (toast: ToastItem | null) => void;

const listeners = new Set<Listener>();
let nextId = 1;
let currentToast: ToastItem | null = null;

function emit(toast: ToastItem | null) {
  currentToast = toast;
  for (const listener of listeners) listener(toast);
}

/** Show a floating Undo toast (default 10s, dismissible). */
export function showUndoToast(input: UndoToastInput) {
  emit({ ...input, id: nextId++ });
}

export function dismissUndoToast() {
  emit(null);
}

function consumeUndoCookie(cookieName: string): UndoToastCookiePayload | null {
  if (typeof document === "undefined") return null;
  const prefix = `${cookieName}=`;
  if (!document.cookie.includes(prefix)) return null;
  const entry = document.cookie.split("; ").find((p) => p.startsWith(prefix));
  if (!entry) return null;
  const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${cookieName}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  try {
    const raw = decodeURIComponent(entry.slice(prefix.length));
    return parseUndoToastPayload(raw);
  } catch {
    return null;
  }
}

function isNextRedirectError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "digest" in err &&
    typeof (err as { digest?: unknown }).digest === "string" &&
    (err as { digest: string }).digest.startsWith("NEXT_REDIRECT")
  );
}

export type UndoToastHostProps<TKind extends string = string> = {
  cookieName: string;
  onRestore: (kind: TKind, id: string) => Promise<{ ok: boolean; message?: string }>;
  trashHref?: string | ((pathname: string) => string);
  /** Container placement classes (default clears mobile bottom bars and hides in print). */
  positionClassName?: string;
};

/** Mounted once in the root layout to render floating Undo toasts. */
export function UndoToastHost<TKind extends string = string>({
  cookieName,
  onRestore,
  trashHref = "/trash",
  positionClassName = "fixed right-4 bottom-20 z-50 sm:bottom-5 print:hidden",
}: UndoToastHostProps<TKind>) {
  const pathname = usePathname();
  const router = useRouter();
  const [toast, setToast] = useState<ToastItem | null>(null);
  const [status, setStatus] = useState<"idle" | "undoing" | "done" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenTsRef = useRef<number>(0);
  const onRestoreRef = useRef(onRestore);
  const trashHrefRef = useRef(trashHref);

  useEffect(() => {
    onRestoreRef.current = onRestore;
    trashHrefRef.current = trashHref;
  }, [onRestore, trashHref]);

  useEffect(() => {
    const onChange: Listener = (next) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      setToast(next);
      setStatus("idle");
      setErrorMsg(null);
      if (next) {
        timerRef.current = setTimeout(() => {
          if (currentToast?.id === next.id) emit(null);
        }, next.durationMs ?? 10000);
      }
    };
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    const checkCookie = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const payload = consumeUndoCookie(cookieName);
      if (!payload || payload.ts <= seenTsRef.current) return;
      seenTsRef.current = payload.ts;
      const undoKind = payload.kind as TKind | undefined;
      const undoId = payload.id;
      const resolvedHref =
        typeof trashHrefRef.current === "function"
          ? trashHrefRef.current(pathname ?? "")
          : trashHrefRef.current;
      showUndoToast({
        message: payload.message,
        ...(undoKind && undoId
          ? {
              trashHref: resolvedHref,
              onUndo: async () => {
                const res = await onRestoreRef.current(undoKind, undoId);
                if (!res.ok) throw new Error(res.message || "Could not restore.");
                router.refresh();
              },
            }
          : { durationMs: 5000 }),
      });
    };
    const onVisibility = () => {
      if (!document.hidden) checkCookie();
    };
    checkCookie();
    const interval = setInterval(checkCookie, 1000);
    window.addEventListener("focus", checkCookie);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", checkCookie);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [cookieName, pathname, router]);

  if (!toast) return null;

  async function handleUndo() {
    if (!toast?.onUndo || status === "undoing") return;
    const activeId = toast.id;
    if (timerRef.current) clearTimeout(timerRef.current);
    setStatus("undoing");
    setErrorMsg(null);
    try {
      await toast.onUndo();
      if (currentToast?.id !== activeId) return;
      setStatus("done");
      timerRef.current = setTimeout(() => {
        if (currentToast?.id === activeId) emit(null);
      }, 2200);
    } catch (err) {
      if (isNextRedirectError(err)) {
        if (currentToast?.id === activeId) emit(null);
        throw err;
      }
      if (currentToast?.id !== activeId) return;
      setStatus("error");
      setErrorMsg(err instanceof Error ? err.message : "Could not undo.");
      timerRef.current = setTimeout(() => {
        if (currentToast?.id === activeId) emit(null);
      }, 5000);
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`${positionClassName} flex max-w-md items-center gap-3 border-2 border-line bg-console px-3.5 py-2.5 text-sm text-paper shadow-[4px_4px_0_0_var(--color-shadow)]`}
    >
      <span className="min-w-0 flex-1">
        {status === "done"
          ? "Reverted."
          : status === "error"
            ? (errorMsg ?? "Could not undo.")
            : toast.message}
      </span>
      {status !== "done" && toast.onUndo && (
        <button
          type="button"
          onClick={handleUndo}
          disabled={status === "undoing"}
          className="shrink-0 cursor-pointer border-2 border-line bg-phosphor px-2.5 py-1 font-pixel text-[8px] text-console hover:bg-amber focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-60"
        >
          {status === "undoing" ? "UNDOING…" : (toast.undoLabel ?? "UNDO")}
        </button>
      )}
      {status === "idle" && toast.trashHref && (
        <Link
          href={toast.trashHref}
          onClick={dismissUndoToast}
          className="shrink-0 cursor-pointer text-xs underline decoration-paper/50 hover:text-amber focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
        >
          Trash
        </Link>
      )}
      <button
        type="button"
        onClick={dismissUndoToast}
        aria-label="Dismiss"
        className="inline-flex shrink-0 cursor-pointer items-center justify-center border border-paper/40 px-1.5 py-0.5 font-pixel text-[8px] text-paper/80 pointer-coarse:min-h-11 pointer-coarse:min-w-11 hover:bg-signal hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
      >
        ✕
      </button>
    </div>
  );
}

/**
 * Wraps a server-action form and triggers a floating Undo toast after it completes.
 * Works directly inside Server Components by passing FormData server actions.
 */
export function UndoForm({
  action,
  undoAction,
  undoFields,
  undoMessage,
  undoLabel = "UNDO",
  className,
  children,
}: {
  action: (formData: FormData) => Promise<void | { ok?: boolean; error?: string }>;
  undoAction: (formData: FormData) => Promise<void | { ok?: boolean; error?: string }>;
  undoFields: Record<string, string>;
  undoMessage: string;
  undoLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  async function handleAction(formData: FormData) {
    const res = await action(formData);
    if (res && typeof res === "object" && "error" in res && res.error) return;
    showUndoToast({
      message: undoMessage,
      undoLabel,
      onUndo: async () => {
        const fd = new FormData();
        for (const [k, v] of Object.entries(undoFields)) fd.set(k, v);
        const undoRes = await undoAction(fd);
        if (undoRes && typeof undoRes === "object" && "error" in undoRes && undoRes.error) {
          throw new Error(undoRes.error);
        }
      },
    });
  }

  return (
    <form action={handleAction} className={className}>
      {children}
    </form>
  );
}
