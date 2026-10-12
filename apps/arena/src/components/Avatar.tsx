"use client";

/* eslint-disable @next/next/no-img-element -- tiny external Codeforces avatars; next/image would need remote config for no gain */
import { useState } from "react";

/** Codeforces avatar, or a pixel placeholder when there is none or it fails to load (userpic is often rate-limited). */
export function Avatar({ src, size = 32, alt = "" }: { src: string | null; size?: number; alt?: string }) {
  const [failed, setFailed] = useState(false);
  const url = src && !src.includes("no-avatar") && !src.includes("no-title") ? (src.startsWith("//") ? `https:${src}` : src) : null;
  if (!url || failed) {
    return (
      <span
        className="grid shrink-0 place-items-center border-2 border-ink bg-beige font-pixel text-ink/60"
        style={{ width: size, height: size, fontSize: Math.max(8, size / 4) }}
        aria-hidden
      >
        ▣
      </span>
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      width={size}
      height={size}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      className="shrink-0 border-2 border-ink object-cover"
      style={{ width: size, height: size }}
    />
  );
}
