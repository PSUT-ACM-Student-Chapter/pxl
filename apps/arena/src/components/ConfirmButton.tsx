"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

export function ConfirmModal({
  open,
  title = "CONFIRM ACTION",
  message,
  confirmLabel = "CONFIRM",
  cancelLabel = "CANCEL",
  secondaryLabel,
  onSecondary,
  danger = true,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  secondaryLabel?: string;
  onSecondary?: () => void;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) dialog.showModal();
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md bg-transparent p-0 backdrop:bg-ink/60"
    >
      <div className="window">
        <div className="window-bar justify-between">
          <span className="flex items-center gap-2">
            <span aria-hidden>{danger ? "⚠" : "?"}</span>
            <span>{title}</span>
          </span>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="border border-paper/40 px-1.5 py-0.5 font-pixel text-[8px] text-paper hover:bg-signal hover:text-white"
          >
            ✕
          </button>
        </div>
        <div className="space-y-4 bg-surface p-5 text-left">
          <p className="whitespace-pre-line text-sm leading-relaxed text-ink">{message}</p>
          <div className="flex flex-wrap justify-end gap-2 border-t-2 border-ink/10 pt-3">
            <button type="button" onClick={onCancel} className="btn btn-ghost !px-3 !py-1.5 !text-[9px]">
              {cancelLabel}
            </button>
            {secondaryLabel && onSecondary && (
              <button type="button" onClick={onSecondary} className="btn btn-ghost !px-3 !py-1.5 !text-[9px]">
                {secondaryLabel}
              </button>
            )}
            <button
              type="button"
              onClick={onConfirm}
              className={
                danger
                  ? "border-2 border-line bg-signal px-3.5 py-1.5 font-pixel text-[9px] text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90"
                  : "btn !px-3.5 !py-1.5 !text-[9px]"
              }
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

export function ConfirmButton({
  message,
  title = "CONFIRM ACTION",
  confirmLabel = "CONFIRM",
  danger = true,
  className = "chip chip-danger",
  buttonTitle,
  children,
}: {
  message: string;
  title?: string;
  confirmLabel?: string;
  danger?: boolean;
  className?: string;
  buttonTitle?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { pending } = useFormStatus();
  const btnRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        title={buttonTitle}
        disabled={pending}
        className={`${className} disabled:opacity-60`}
        onClick={() => setOpen(true)}
      >
        {children}
      </button>
      <ConfirmModal
        open={open}
        title={title}
        message={message}
        confirmLabel={confirmLabel}
        danger={danger}
        onCancel={() => setOpen(false)}
        onConfirm={() => {
          setOpen(false);
          btnRef.current?.form?.requestSubmit();
        }}
      />
    </>
  );
}
