"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { restoreReviewsTrashAction } from "@/app/admin/trash-actions";
import type { UndoToastPayload } from "@/lib/undo-toast";

const COOKIE_NAME = "pxl_reviews_undo";

function readToastCookie(): UndoToastPayload | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${COOKIE_NAME}=`));
  if (!match) return null;
  try {
    const raw = decodeURIComponent(match.slice(COOKIE_NAME.length + 1));
    const parsed = JSON.parse(raw) as UndoToastPayload;
    if (typeof parsed?.message === "string" && typeof parsed?.ts === "number") return parsed;
  } catch {}
  return null;
}

function clearToastCookie() {
  if (typeof document === "undefined") return;
  document.cookie = `${COOKIE_NAME}=; Max-Age=0; path=/; SameSite=Lax`;
}

/**
 * Floating bottom-right notification toast with an instant Undo button for soft-deleted items.
 * Mounted once in RootLayout so it survives redirect() and revalidatePath() cleanly.
 */
export function UndoToast({ initial }: { initial: UndoToastPayload | null }) {
  const router = useRouter();
  const [toast, setToast] = useState<UndoToastPayload | null>(initial);
  const [pending, startTransition] = useTransition();

  // Sync whenever the server passes a newer toast or a client cookie arrives.
  useEffect(() => {
    const t = setTimeout(() => {
      const next = initial ?? readToastCookie();
      if (next) {
        setToast(next);
        clearToastCookie();
      }
    }, 0);
    return () => clearTimeout(t);
  }, [initial]);

  useEffect(() => {
    if (!toast) return;
    const ms = toast.kind && toast.id ? 8000 : 4500;
    const t = setTimeout(() => setToast(null), ms);
    return () => clearTimeout(t);
  }, [toast]);

  if (!toast) return null;

  const handleUndo = () => {
    if (!toast.kind || !toast.id || pending) return;
    const { kind, id } = toast;
    startTransition(async () => {
      const res = await restoreReviewsTrashAction(kind, id);
      setToast({ message: res.message, ts: Date.now() });
      router.refresh();
    });
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed right-4 bottom-5 z-50 flex max-w-md items-center gap-3 border-[3px] border-ink bg-navy px-4 py-2.5 text-sm text-paper shadow-[4px_4px_0_0_var(--color-ink)]"
    >
      <span className="min-w-0 flex-1 break-words font-mono text-xs">{toast.message}</span>
      {toast.kind && toast.id && (
        <button
          type="button"
          disabled={pending}
          onClick={handleUndo}
          className="shrink-0 border-2 border-ink bg-phosphor px-2.5 py-1 font-pixel text-[8px] text-navy hover:brightness-105 disabled:opacity-60"
        >
          {pending ? "…" : "UNDO"}
        </button>
      )}
      <button
        type="button"
        onClick={() => setToast(null)}
        aria-label="Dismiss"
        className="shrink-0 px-1 font-mono text-base leading-none text-paper/70 hover:text-paper"
      >
        ×
      </button>
    </div>
  );
}
