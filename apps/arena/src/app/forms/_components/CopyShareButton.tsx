"use client";

import { useState } from "react";

export function CopyShareButton({ path, label = "COPY LINK" }: { path: string; label?: string }) {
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
    <button type="button" onClick={copy} className="chip text-xs">
      {copied ? "✔ COPIED" : `🔗 ${label}`}
    </button>
  );
}

export function ConfirmActionButton({
  action,
  fields,
  label,
  confirmText,
  danger = false,
}: {
  action: (formData: FormData) => void | Promise<void>;
  fields: Record<string, string>;
  label: string;
  confirmText?: string;
  danger?: boolean;
}) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (confirmText && !window.confirm(confirmText)) e.preventDefault();
      }}
    >
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button type="submit" className={`chip text-xs ${danger ? "chip-danger" : ""}`}>
        {label}
      </button>
    </form>
  );
}
