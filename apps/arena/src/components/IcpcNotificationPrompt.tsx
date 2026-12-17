"use client";

import { useEffect, useState } from "react";
import { captureArenaEvent } from "@/components/PostHogAnalytics";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export type IcpcPromptRole = "balloon_runner" | "judge" | "admin" | "contestant" | "print_queue";

type PromptState = "loading" | "off" | "enabled" | "just-enabled" | "denied" | "ios-install" | "unsupported";

const ROLE_COPY: Record<
  IcpcPromptRole,
  {
    icon: string;
    badge: string;
    title: string;
    body: string;
    cta: string;
    accentBorder: string;
    accentBg: string;
  }
> = {
  balloon_runner: {
    icon: "🎈",
    badge: "BALLOON RUNNER ALERTS",
    title: "Never miss a balloon delivery",
    body: "Enable push notifications so your device buzzes the instant a team gets Accepted and needs a balloon.",
    cta: "ENABLE BALLOON ALERTS",
    accentBorder: "border-amber-500/70",
    accentBg: "bg-amber-500/10",
  },
  judge: {
    icon: "⚖️",
    badge: "JUDGE CONSOLE ALERTS",
    title: "Get pinged when teams need a judge",
    body: "Enable notifications for new clarifications, hybrid manual reviews, and critical DOMjudge alerts—even in a background tab.",
    cta: "ENABLE JUDGE ALERTS",
    accentBorder: "border-acm/70",
    accentBg: "bg-acm/10",
  },
  admin: {
    icon: "🛡️",
    badge: "CONTEST OPS ALERTS",
    title: "Stay ahead of live contest events",
    body: "Enable push notifications for DOMjudge health alerts, clarifications, and any events routed to Admins.",
    cta: "ENABLE OPS ALERTS",
    accentBorder: "border-line/70",
    accentBg: "bg-panel",
  },
  contestant: {
    icon: "🏆",
    badge: "CONTESTANT ALERTS",
    title: "Hear verdicts & announcements right away",
    body: "Enable notifications so you know immediately when your submission is judged or judges broadcast an announcement.",
    cta: "ENABLE CONTEST ALERTS",
    accentBorder: "border-emerald-600/70",
    accentBg: "bg-emerald-500/10",
  },
  print_queue: {
    icon: "🖨️",
    badge: "PRINT QUEUE ALERTS",
    title: "Instant lab print request alerts",
    body: "Enable notifications so you're alerted the moment a team queues code for printing.",
    cta: "ENABLE PRINT ALERTS",
    accentBorder: "border-sky/80",
    accentBg: "bg-sky/10",
  },
};

/**
 * Role-tailored, non-intrusive prompt encouraging ICPC staff and contestants
 * to turn on live notifications (Web Push when signed in + VAPID configured,
 * or browser Notifications API for standalone lab-PC team sessions).
 * Auto-hides once enabled or dismissed for the current session.
 */
export function IcpcNotificationPrompt({
  role,
  contestSlug,
  pushPublicKey,
  canSubscribePush = true,
  persistent = false,
  onPermissionGranted,
}: {
  role: IcpcPromptRole;
  contestSlug: string;
  pushPublicKey: string | null;
  /** False for standalone /c/CODE team sessions without an Arena account (uses browser Notification API only). */
  canSubscribePush?: boolean;
  /** When true (e.g. Balloon Runner & Judge), banner stays visible until notifications are enabled, then removes itself. */
  persistent?: boolean;
  onPermissionGranted?: () => void;
}) {
  const dismissKey = `pxl:icpc-notif-dismiss:${contestSlug}:${role}`;
  const useWebPush = Boolean(pushPublicKey && canSubscribePush);

  const [state, setState] = useState<PromptState>("loading");
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testMsg, setTestMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const timer = setTimeout(async () => {
      if (!persistent) {
        try {
          if (sessionStorage.getItem(dismissKey) === "1") {
            if (!cancelled) setDismissed(true);
            return;
          }
        } catch {
          // ignore storage errors
        }
      }

      const ua = navigator.userAgent;
      const isIos =
        /iPad|iPhone|iPod/.test(ua) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      const isStandalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        (navigator as unknown as { standalone?: boolean }).standalone === true;

      if (useWebPush && isIos && !isStandalone) {
        if (!cancelled) setState("ios-install");
        return;
      }

      if (typeof Notification === "undefined") {
        if (!cancelled) setState("unsupported");
        return;
      }

      if (Notification.permission === "denied") {
        if (!cancelled) setState("denied");
        return;
      }

      if (useWebPush) {
        if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
          if (!cancelled) setState(Notification.permission === "granted" ? "enabled" : "off");
          return;
        }
        try {
          const reg = await navigator.serviceWorker.getRegistration("/");
          const sub = reg ? await reg.pushManager.getSubscription() : null;
          if (!cancelled) setState(sub ? "enabled" : "off");
        } catch {
          if (!cancelled) setState("off");
        }
      } else {
        if (!cancelled) setState(Notification.permission === "granted" ? "enabled" : "off");
      }
    }, 0);

    const onSync = (e: Event) => {
      const next = (e as CustomEvent<string>).detail;
      if (next === "on") setState("enabled");
      else if (next === "off") setState("off");
      else if (next === "denied") setState("denied");
    };
    document.addEventListener("pxl:push", onSync);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("pxl:push", onSync);
    };
  }, [dismissKey, persistent, useWebPush]);

  // Auto-remove the confirmation banner shortly after enabling so the screen stays clean
  useEffect(() => {
    if (state !== "just-enabled") return;
    const t = setTimeout(() => setState("enabled"), 4500);
    return () => clearTimeout(t);
  }, [state]);

  function dismiss() {
    setDismissed(true);
    try {
      sessionStorage.setItem(dismissKey, "1");
    } catch {
      // ignore
    }
  }

  async function handleEnable() {
    setBusy(true);
    setErrorMsg(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        captureArenaEvent("icpc_notif_prompt_result", { role, result: perm });
        setState(perm === "denied" ? "denied" : "off");
        if (perm !== "denied") setErrorMsg("Notification permission was dismissed.");
        return;
      }

      if (useWebPush && pushPublicKey && "serviceWorker" in navigator && "PushManager" in window) {
        const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(pushPublicKey),
        });
        const res = await fetch("/api/push", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(sub.toJSON()),
        });
        if (!res.ok) {
          await sub.unsubscribe().catch(() => {});
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || "Could not save push subscription.");
        }
        document.dispatchEvent(new CustomEvent("pxl:push", { detail: "on" }));
      }

      captureArenaEvent("icpc_notif_prompt_result", { role, result: "granted" });
      onPermissionGranted?.();
      setState("just-enabled");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not enable notifications on this browser.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTestPing() {
    setBusy(true);
    setTestMsg(null);
    try {
      if (useWebPush) {
        const res = await fetch("/api/push", { method: "PUT" });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
        setTestMsg(data.ok ? "Test push sent!" : "Check your device notification settings.");
      } else if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        new Notification(`${ROLE_COPY[role].icon} Alerts active!`, {
          body: "You'll receive live contest notifications on this device.",
        });
        setTestMsg("Test notification displayed!");
      }
    } catch {
      setTestMsg("Could not send test notification.");
    } finally {
      setBusy(false);
    }
  }

  if (dismissed || state === "loading" || state === "enabled" || state === "unsupported") {
    return null;
  }

  const copy = ROLE_COPY[role];

  if (state === "just-enabled") {
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 border-2 border-emerald-600/70 bg-emerald-500/10 px-4 py-3"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-lg shrink-0" aria-hidden="true">✅</span>
          <div className="min-w-0">
            <p className="font-mono text-xs font-bold uppercase text-title">
              Notifications enabled on this device
            </p>
            <p className="font-term text-sm text-ink/80">
              {testMsg ||
                (useWebPush
                  ? "You'll receive instant push alerts even when this tab is in the background."
                  : "You'll receive instant browser alerts while this contest tab is open.")}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleTestPing()}
            className="btn btn-ghost text-xs"
          >
            {busy ? "SENDING…" : "SEND TEST"}
          </button>
          <button
            type="button"
            onClick={dismiss}
            className="px-2 py-1 font-mono text-xs text-ink/65 hover:text-ink"
            aria-label="Dismiss"
          >
            ✕
          </button>
        </div>
      </div>
    );
  }

  if (state === "ios-install") {
    return (
      <div
        role="region"
        aria-label={copy.badge}
        className={`flex flex-wrap items-center justify-between gap-3 border-2 ${copy.accentBorder} ${copy.accentBg} px-4 py-3`}
      >
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <span className="text-lg shrink-0" aria-hidden="true">{copy.icon}</span>
          <div className="space-y-0.5 min-w-0">
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-title">
              {copy.badge} · iOS SETUP REQUIRED
            </p>
            <p className="font-term text-sm text-ink/85">
              On iPhone/iPad, tap <strong>Share → Add to Home Screen</strong>, then open PXL Arena from your home screen to enable push alerts.
            </p>
          </div>
        </div>
        {!persistent && (
          <button
            type="button"
            onClick={dismiss}
            className="font-mono text-xs underline text-ink/65 hover:text-ink shrink-0"
          >
            Got it
          </button>
        )}
      </div>
    );
  }

  if (state === "denied") {
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 border-2 border-signal/60 bg-signal/10 px-4 py-2.5"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="text-base shrink-0" aria-hidden="true">🔕</span>
          <p className="font-mono text-xs text-ink">
            Push notifications are blocked on this browser. Allow notifications in your browser&apos;s site settings to receive live {copy.badge.toLowerCase()}.
          </p>
        </div>
        {!persistent && (
          <button
            type="button"
            onClick={dismiss}
            className="font-mono text-xs text-ink/60 hover:text-ink shrink-0"
            aria-label="Dismiss"
          >
            ✕
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label={copy.badge}
      className={`border-2 ${copy.accentBorder} ${copy.accentBg} px-4 py-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <span
            className="flex h-10 w-10 shrink-0 items-center justify-center border-2 border-line/40 bg-panel text-xl"
            aria-hidden="true"
          >
            {copy.icon}
          </span>
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink/70">
                {copy.badge}
              </span>
              {useWebPush && (
                <span className="border border-line/30 bg-panel px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-ink/75">
                  WORKS IN BACKGROUND
                </span>
              )}
            </div>
            <p className="font-pixel text-xs text-title sm:text-sm">{copy.title}</p>
            <p className="font-term text-sm text-ink/85">{copy.body}</p>
            {errorMsg && <p className="font-mono text-xs text-signal pt-1">{errorMsg}</p>}
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleEnable()}
            className="btn btn-primary w-full sm:w-auto py-3 sm:py-2 text-sm sm:text-xs font-bold"
          >
            {busy ? "ENABLING…" : `🔔 ${copy.cta}`}
          </button>
          {!persistent && (
            <button
              type="button"
              disabled={busy}
              onClick={dismiss}
              className="btn btn-ghost w-full sm:w-auto text-xs"
            >
              Not now
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
