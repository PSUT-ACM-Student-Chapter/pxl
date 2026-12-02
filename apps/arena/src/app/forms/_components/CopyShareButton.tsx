"use client";

import { useEffect, useRef, useState } from "react";

export function CopyShareButton({
  path,
  label = "SHARE",
  className = "chip text-xs",
}: {
  path: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  function markCopied() {
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 2000);
  }

  async function copy() {
    const url = new URL(path, window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(url);
      markCopied();
      return;
    } catch {
      // Fallback for non-HTTPS origins where navigator.clipboard is unavailable.
      let ta: HTMLTextAreaElement | null = null;
      try {
        ta = document.createElement("textarea");
        ta.value = url;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        if (document.execCommand("copy")) {
          markCopied();
          return;
        }
      } catch {
        // Fall through to prompt.
      } finally {
        ta?.remove();
      }
      window.prompt("Copy form link:", url);
    }
  }

  return (
    <button type="button" onClick={copy} title={`Copy full link (${path})`} className={className}>
      {copied ? "✔ LINK COPIED" : `🔗 ${label}`}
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
