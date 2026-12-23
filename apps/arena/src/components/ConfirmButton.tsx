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
          <Button variant={danger ? "danger" : "primary"} size="sm" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="whitespace-pre-line text-sm leading-relaxed text-ink">{message}</p>
    </Dialog>
  );
}

export function ConfirmButton({
  message,
  title,
  confirmLabel,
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
