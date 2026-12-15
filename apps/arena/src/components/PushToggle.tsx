"use client";

import { useEffect, useState } from "react";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { showUndoToast } from "./UndoToast";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

type State = "loading" | "unconfigured" | "ios-install" | "unsupported" | "denied" | "off" | "on";

/**
 * One-tap Web Push toggle for phones & desktops.
 * Shows an iOS "Add to Home Screen" guide when opened in regular iOS Safari.
 */
export function PushToggle({
  publicKey,
  variant = "card",
  onEnabled,
}: {
  publicKey: string | null;
  variant?: "card" | "compact";
  onEnabled?: () => void;
}) {
  const [state, setState] = useState<State>(publicKey ? "loading" : "unconfigured");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!publicKey) return;
    let cancelled = false;

    const timer = setTimeout(async () => {
      const ua = navigator.userAgent;
      const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      const isStandalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        (navigator as unknown as { standalone?: boolean }).standalone === true;

      if (isIos && !isStandalone) {
        if (!cancelled) setState("ios-install");
        return;
      }
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        if (!cancelled) setState("unsupported");
        return;
      }
      if (Notification.permission === "denied") {
        if (!cancelled) setState("denied");
        return;
      }
      try {
        const reg = await navigator.serviceWorker.getRegistration("/");
        const sub = reg ? await reg.pushManager.getSubscription() : null;
        if (!cancelled) setState(sub ? "on" : "off");
      } catch {
        if (!cancelled) setState("off");
      }
    }, 0);

    const onSync = (e: Event) => {
      const next = (e as CustomEvent<State>).detail;
      if (next) setState(next);
    };
    document.addEventListener("pxl:push", onSync);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("pxl:push", onSync);
    };
  }, [publicKey]);

  const broadcastState = (next: State) => {
    setState(next);
    document.dispatchEvent(new CustomEvent<State>("pxl:push", { detail: next }));
  };

  if (state === "unconfigured" || state === "loading") return null;

  async function enable(): Promise<boolean> {
    if (!publicKey) return false;
    setBusy(true);
    setMsg(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        captureArenaEvent("web_push_prompt_result", { result: perm === "denied" ? "denied" : "dismissed" });
        broadcastState(perm === "denied" ? "denied" : "off");
        setMsg("Permission was not granted.");
        return false;
      }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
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
      captureArenaEvent("web_push_prompt_result", { result: "granted", $set: { has_web_push: true } });
      onEnabled?.();
      broadcastState("on");
      setMsg("Enabled on this device. You'll receive alerts even when the browser is closed.");
      return true;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Couldn't enable push notifications on this browser.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMsg(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        const res = await fetch("/api/push", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        if (!res.ok) throw new Error("Couldn't remove subscription from server.");
        await sub.unsubscribe();
      }
      captureArenaEvent("web_push_disabled", { $set: { has_web_push: false } });
      broadcastState("off");
      setMsg("Disabled on this device.");
      showUndoToast({
        message: "Push notifications disabled on this device.",
        undoLabel: "RE-ENABLE",
        onUndo: async () => {
          const ok = await enable();
          if (!ok) throw new Error("Couldn't re-enable push notifications.");
        },
      });
    } catch {
      setMsg("Couldn't disable push notifications.");
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/push", { method: "PUT" });
      const data = (await res.json()) as { ok?: boolean };
      setMsg(data.ok ? "Test notification sent!" : "No active subscription found — try disabling and re-enabling.");
    } catch {
      setMsg("Couldn't send test notification.");
    } finally {
      setBusy(false);
    }
  }

  if (variant === "compact") {
    if (state !== "off" && !msg) return null;
    return (
      <div className="border-b-2 border-ink/15 bg-surface px-3 py-2 font-sans text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-ink/85">
            {state === "on"
              ? "✓ Push alerts enabled"
              : state === "denied"
                ? "🚫 Push alerts blocked in browser settings"
                : "📱 Turn on phone & browser push"}
          </span>
          {state === "off" && (
            <button
              type="button"
              onClick={enable}
              disabled={busy}
              className="shrink-0 font-semibold text-acm-dark underline disabled:opacity-50"
            >
              {busy ? "Enabling…" : "Enable ▶"}
            </button>
          )}
        </div>
        {msg && state === "off" && <p className="mt-1 text-[11px] text-ink/75">{msg}</p>}
      </div>
    );
  }

  return (
    <div className="border-2 border-line/25 bg-panel px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-title">📱 Mobile &amp; browser push notifications</p>
          {state === "ios-install" && (
            <p className="mt-0.5 text-xs text-ink/75">
              On iPhone/iPad: tap <strong>Share → Add to Home Screen</strong>, then open PXL Arena from your Home Screen to enable push alerts.
            </p>
          )}
          {state === "unsupported" && (
            <p className="mt-0.5 text-xs text-ink/75">This browser doesn&apos;t support Web Push notifications.</p>
          )}
          {state === "denied" && (
            <p className="mt-0.5 text-xs text-ink/75">
              Notifications are blocked for this site in your browser settings. Re-allow them there to enable push alerts.
            </p>
          )}
          {state === "off" && (
            <p className="mt-0.5 text-xs text-ink/75">
              Get Arena alerts (duels, coaching, training, round reminders) on your phone even when the browser is closed.
            </p>
          )}
          {state === "on" && (
            <p className="mt-0.5 text-xs text-ink/75">Active on this device.</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {state === "off" && (
            <button type="button" onClick={enable} disabled={busy} className="btn">
              {busy ? "ENABLING…" : "ENABLE PUSH"}
            </button>
          )}
          {state === "on" && (
            <>
              <button type="button" onClick={sendTest} disabled={busy} className="chip">
                SEND TEST
              </button>
              <button type="button" onClick={disable} disabled={busy} className="chip chip-danger">
                DISABLE
              </button>
            </>
          )}
        </div>
      </div>
      {msg && <p className="mt-2 text-xs font-medium text-acm-dark">{msg}</p>}
    </div>
  );
}
