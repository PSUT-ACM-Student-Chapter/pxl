"use client";

import { useState } from "react";

/** Copies the current page's link (for sharing a Mini Div lobby). */
export function CopyButtonInline() {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(location.href.split("?")[0]);
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        } catch {
          // clipboard blocked
        }
      }}
    >
      {done ? "✓ LINK COPIED" : "✉ COPY INVITE LINK"}
    </button>
  );
}
