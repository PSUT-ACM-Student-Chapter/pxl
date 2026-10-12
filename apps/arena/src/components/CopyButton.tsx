"use client";

import { useState } from "react";

export function CopyButton({ text, label = "COPY LINK" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        } catch {
          // clipboard blocked
        }
      }}
    >
      {done ? "✓ COPIED" : label}
    </button>
  );
}
