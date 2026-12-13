"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { restoreReviewsTrashAction } from "@/app/admin/trash-actions";
import type { ReviewsTrashKind } from "@/lib/trash";

export type UndoToastInput = {
  message: string;
  undoLabel?: string;
  trashHref?: string;
  durationMs?: number;
  onUndo?: () => Promise<void> | void;
};

type ToastItem = UndoToastInput & { id: number };
type Listener = (toast: ToastItem | null) => void;

type CookieUndoPayload = {
  message: string;
  kind?: ReviewsTrashKind;
  id?: string;
  ts: number;
};

const COOKIE_NAME = "pxl_reviews_undo";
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

function consumeUndoCookie(): CookieUndoPayload | null {
  if (typeof document === "undefined") return null;
  if (!document.cookie.includes(`${COOKIE_NAME}=`)) return null;
  const parts = document.cookie.split("; ");
  const entry = parts.find((p) => p.startsWith(`${COOKIE_NAME}=`));
  if (!entry) return null;
  document.cookie = `${COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`;
  try {
    const raw = decodeURIComponent(entry.slice(COOKIE_NAME.length + 1));
    const parsed = JSON.parse(raw) as Partial<CookieUndoPayload>;
    if (typeof parsed.message === "string" && parsed.message.trim() && typeof parsed.ts === "number") {
      return {
        message: parsed.message,
        ...(typeof parsed.kind === "string" && typeof parsed.id === "string" && parsed.id
          ? { kind: parsed.kind as ReviewsTrashKind, id: parsed.id }
          : {}),
        ts: parsed.ts,
      };
    }
  } catch {
    // Ignore malformed cookies.
  }
  return null;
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

/** Mounted once in the root layout to render floating Undo toasts. */
export function UndoToastHost() {
  const pathname = usePathname();
  const router = useRouter();
  const [toast, setToast] = useState<ToastItem | null>(null);
  const [status, setStatus] = useState<"idle" | "undoing" | "done" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenTsRef = useRef<number>(0);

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
      const payload = consumeUndoCookie();
      if (!payload || payload.ts <= seenTsRef.current) return;
      seenTsRef.current = payload.ts;
      const undoKind = payload.kind;
      const undoId = payload.id;
      const isTrainerArea = pathname?.startsWith("/trainer");
      showUndoToast({
        message: payload.message,
        ...(undoKind && undoId
          ? {
              trashHref: isTrainerArea ? "/trainer" : "/admin/trash",
              onUndo: async () => {
                const res = await restoreReviewsTrashAction(undoKind, undoId);
                if (!res.ok) throw new Error(res.message || "Could not restore.");
                router.refresh();
              },
            }
          : { durationMs: 5000 }),
      });
    };
    checkCookie();
    const interval = setInterval(checkCookie, 1000);
    window.addEventListener("focus", checkCookie);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", checkCookie);
    };
  }, [pathname, router]);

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
      className="fixed right-4 bottom-5 z-50 flex max-w-md items-center gap-3 border-2 border-line bg-console px-3.5 py-2.5 text-sm text-paper shadow-[4px_4px_0_0_var(--color-shadow)]"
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
          className="shrink-0 border-2 border-line bg-phosphor px-2.5 py-1 font-pixel text-[8px] text-console hover:bg-amber disabled:opacity-60"
        >
          {status === "undoing" ? "UNDOING…" : (toast.undoLabel ?? "UNDO")}
        </button>
      )}
      {status === "idle" && toast.trashHref && (
        <Link
          href={toast.trashHref}
          onClick={dismissUndoToast}
          className="shrink-0 text-xs underline decoration-paper/50 hover:text-amber"
        >
          Trash
        </Link>
      )}
      <button
        type="button"
        onClick={dismissUndoToast}
        aria-label="Dismiss"
        className="shrink-0 border border-paper/40 px-1.5 py-0.5 font-pixel text-[8px] text-paper/80 hover:bg-signal hover:text-white"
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
