"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

export type DialogSize = "sm" | "md" | "lg" | "xl";

const SIZE_CLS: Record<DialogSize, string> = {
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-3xl",
  xl: "max-w-5xl",
};

/**
 * Unified accessible modal dialog built on native `<dialog>`.
 * Handles Escape, backdrop click (without misfiring on drag-selection), focus restoration,
 * sticky header/footer, scrollable body on small viewports, and readable light/dark contrast.
 */
export function Dialog({
  open,
  onClose,
  title,
  icon,
  description,
  size = "md",
  disableClose = false,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  icon?: ReactNode;
  description?: ReactNode;
  size?: DialogSize;
  /** Disables Escape, backdrop dismissal, and the header close button while an async submit is in flight. */
  disableClose?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pointerStartedOnBackdrop = useRef(false);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (prevFocused && prevFocused.isConnected) prevFocused.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        if (!disableClose) onClose();
      }}
      onPointerDown={(e) => {
        pointerStartedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (!disableClose && pointerStartedOnBackdrop.current && e.target === e.currentTarget) {
          onClose();
        }
        pointerStartedOnBackdrop.current = false;
      }}
      className={`m-auto w-[calc(100%-1.5rem)] ${SIZE_CLS[size]} bg-transparent p-0 text-ink backdrop:bg-console/65`}
    >
      <div className="flex max-h-[calc(100dvh-2.5rem)] flex-col overflow-hidden rounded-[2px] border-2 border-line bg-panel text-left shadow-[var(--shadow-pixel)]">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b-2 border-line-soft bg-panel px-3.5 py-2.5 font-pixel text-[0.7rem] tracking-[0.06em] text-title">
          <div className="flex min-w-0 items-center gap-2">
            {icon && <span aria-hidden className="shrink-0">{icon}</span>}
            <h2 id={titleId} className="min-w-0 truncate">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!disableClose) onClose();
            }}
            disabled={disableClose}
            aria-label="Close dialog"
            className="inline-flex min-h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] border border-line/35 bg-surface px-1.5 font-mono text-xs font-bold text-ink transition-colors pointer-coarse:min-h-11 pointer-coarse:min-w-11 hover:border-signal hover:bg-signal hover:text-white focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-50"
          >
            ✕
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto bg-surface p-4 sm:p-5">
          {description && (
            <p id={descId} className="mb-3 text-sm text-ink/75">
              {description}
            </p>
          )}
          {children}
        </div>

        {footer && (
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t-2 border-line-soft bg-panel px-4 py-3 sm:px-5">
            {footer}
          </footer>
        )}
      </div>
    </dialog>
  );
}
