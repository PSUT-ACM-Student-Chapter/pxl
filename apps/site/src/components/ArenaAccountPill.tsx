"use client";

import { useEffect, useState } from "react";

type SessionInfo = {
  signedIn: true;
  name: string;
  handle: string | null;
  profileUrl: string;
};

/**
 * Progressive-enhancement header button on psutacm.com:
 * Checks Arena's CORS-whitelisted /api/auth/session endpoint with credentials
 * and upgrades the "▶ ARENA" CTA to show the signed-in handle when available.
 */
export function ArenaAccountPill({ arenaUrl }: { arenaUrl: string }) {
  const [session, setSession] = useState<SessionInfo | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const base = arenaUrl.replace(/\/+$/, "");
    fetch(`${base}/api/auth/session`, {
      credentials: "include",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.signedIn === true) setSession(data as SessionInfo);
      })
      .catch(() => {
        // Offline, blocked third-party cookies, or cross-origin error: fall back cleanly.
      });
    return () => controller.abort();
  }, [arenaUrl]);

  if (session) {
    const label = session.handle ? `@${session.handle}` : session.name.split(" ")[0];
    return (
      <a
        href={session.profileUrl || arenaUrl}
        className="btn ml-auto !px-3 !py-2 !text-[9px] lg:ml-0"
        title={`Signed in to PXL Arena as ${session.handle ? `@${session.handle}` : session.name}`}
      >
        <span className="inline-block h-2 w-2 rounded-full bg-phosphor" aria-hidden /> {label}
      </a>
    );
  }

  return (
    <a href={arenaUrl} className="btn ml-auto !px-3 !py-2 !text-[9px] lg:ml-0">
      ▶ ARENA
    </a>
  );
}
