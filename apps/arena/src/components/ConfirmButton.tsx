"use client";

import { useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";

export function ConfirmModal({
  open,
  title = "Confirm action",
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  secondaryLabel,
  onSecondary,
  danger = true,
  confirmDisabled = false,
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
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      icon={danger ? "⚠" : "?"}
      size="sm"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {cancelLabel}
          </Button>
          {secondaryLabel && onSecondary && (
            <Button variant="secondary" size="sm" onClick={onSecondary}>
              {secondaryLabel}
            </Button>
          )}
          <Button variant={danger ? "danger" : "primary"} size="sm" disabled={confirmDisabled} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="whitespace-pre-line text-sm leading-relaxed text-ink">{message}</p>
    </Dialog>
  );
}

export type ConfirmModalSpec = {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
};

export type PendingConfirm = ConfirmModalSpec & {
  onConfirm: () => void;
};

export function PendingConfirmModal({
  pending,
  onClear,
  confirmDisabled = false,
}: {
  pending: PendingConfirm | null;
  onClear: () => void;
  confirmDisabled?: boolean;
}) {
  return (
    <ConfirmModal
      open={Boolean(pending)}
      title={pending?.title ?? "Confirm action"}
      message={pending?.message ?? ""}
      confirmLabel={pending?.confirmLabel ?? "Confirm"}
      cancelLabel={pending?.cancelLabel}
      danger={pending?.danger ?? true}
      confirmDisabled={confirmDisabled}
      onCancel={onClear}
      onConfirm={() => {
        if (confirmDisabled) return;
        const fn = pending?.onConfirm;
        onClear();
        fn?.();
      }}
    />
  );
}

export function ConfirmButton({
  message,
  title,
  confirmLabel,
  danger = true,
  className = "chip chip-danger",
  buttonTitle,
  disabled = false,
  ariaPressed,
  pendingText,
  children,
}: {
  message: string;
  title?: string;
  confirmLabel?: string;
  danger?: boolean;
  className?: string;
  buttonTitle?: string;
  disabled?: boolean;
  ariaPressed?: boolean;
  pendingText?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { pending } = useFormStatus();
  const btnRef = useRef<HTMLButtonElement>(null);
  const isDisabled = disabled || pending;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        title={buttonTitle}
        disabled={isDisabled}
        aria-pressed={ariaPressed}
        aria-haspopup="dialog"
        className={`${className}${pending ? " opacity-60" : ""}`}
        onClick={() => {
          if (!isDisabled) setOpen(true);
        }}
      >
        {pending && pendingText ? pendingText : children}
      </button>
      <ConfirmModal
        open={open}
        title={title}
        message={message}
        confirmLabel={confirmLabel}
        danger={danger}
        confirmDisabled={isDisabled}
        onCancel={() => setOpen(false)}
        onConfirm={() => {
          if (isDisabled) return;
          setOpen(false);
          btnRef.current?.form?.requestSubmit();
        }}
      />
    </>
  );
}
