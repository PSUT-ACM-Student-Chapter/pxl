"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { ConfirmButton } from "@/components/ConfirmButton";
import { UndoForm } from "@/components/UndoToast";

export function CopyShareButton({
  path,
  label = "COPY LINK",
  className = "chip text-xs",
}: {
  path: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    const url = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy form link:", url);
    }
  }

  return (
    <button type="button" onClick={copy} className={className}>
      {copied ? "✔ COPIED" : `🔗 ${label}`}
    </button>
  );
}

function PendingSubmitChip({ label, danger }: { label: string; danger: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={`chip text-xs disabled:opacity-60 ${danger ? "chip-danger" : ""}`}>
      {label}
    </button>
  );
}

export function ConfirmActionButton({
  action,
  fields,
  label,
  confirmText,
  confirmTitle,
  confirmLabel,
  danger = false,
  confirmDanger,
  undoAction,
  undoFields,
  undoMessage,
  undoLabel = "UNDO",
}: {
  action: (formData: FormData) => void | Promise<void>;
  fields: Record<string, string>;
  label: string;
  confirmText?: string;
  confirmTitle?: string;
  confirmLabel?: string;
  danger?: boolean;
  confirmDanger?: boolean;
  undoAction?: (formData: FormData) => void | Promise<void>;
  undoFields?: Record<string, string>;
  undoMessage?: string;
  undoLabel?: string;
}) {
  const modalDanger = confirmDanger ?? danger;
  const inner = (
    <>
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {confirmText ? (
        <ConfirmButton
          message={confirmText}
          title={confirmTitle ?? (modalDanger ? "CONFIRM DELETE" : "CONFIRM ACTION")}
          confirmLabel={confirmLabel ?? label}
          danger={modalDanger}
          className={`chip text-xs ${danger ? "chip-danger" : ""}`}
        >
          {label}
        </ConfirmButton>
      ) : (
        <PendingSubmitChip label={label} danger={danger} />
      )}
    </>
  );

  if (undoAction && undoFields && undoMessage) {
    return (
      <UndoForm
        action={async (fd) => {
          await action(fd);
        }}
        undoAction={async (fd) => {
          await undoAction(fd);
        }}
        undoFields={undoFields}
        undoMessage={undoMessage}
        undoLabel={undoLabel}
      >
        {inner}
      </UndoForm>
    );
  }

  return <form action={action}>{inner}</form>;
}
