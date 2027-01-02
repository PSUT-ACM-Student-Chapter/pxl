"use client";

import { useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@pxl/ui/Button";
import { Dialog } from "@pxl/ui/Dialog";

/**
 * A button that asks first before submitting its enclosing <form>.
 * Uses @pxl/ui/Dialog for accessible focus management, Escape/backdrop dismissal,
 * and reliable requestSubmit() across browsers (including inside UndoForm).
 */
export function ConfirmSubmit({
  label,
  title,
  message,
  confirmLabel = "YES, DO IT",
  className = "btn btn-danger",
  danger = true,
}: {
  label: ReactNode;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  className?: string;
  danger?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const { pending } = useFormStatus();

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={className}
        disabled={pending}
        aria-haspopup="dialog"
        onClick={() => {
          if (!pending) setOpen(true);
        }}
      >
        {pending ? "WORKING…" : label}
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        icon={danger ? "⚠" : "?"}
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              CANCEL
            </Button>
            <Button
              variant={danger ? "danger" : "primary"}
              size="sm"
              disabled={pending}
              onClick={() => {
                if (pending) return;
                setOpen(false);
                btnRef.current?.form?.requestSubmit();
              }}
            >
              {confirmLabel}
            </Button>
          </>
        }
      >
        <div className="text-sm leading-relaxed text-ink">{message}</div>
      </Dialog>
    </>
  );
}
