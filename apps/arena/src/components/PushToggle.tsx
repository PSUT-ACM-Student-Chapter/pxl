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
  bannerTitle,
  bannerDescription,
}: {
  publicKey: string | null;
  variant?: "card" | "compact" | "banner";
  onEnabled?: () => void;
  bannerTitle?: string;
  bannerDescription?: string;
}) {
  const [state, setState] = useState<State>(publicKey ? "loading" : "unconfigured");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [wasAlreadyOn, setWasAlreadyOn] = useState(false);
  const [dismissed, setDismissed] = useState(false);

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
        if (!cancelled) {
          if (sub) {
            setWasAlreadyOn(true);
            setState("on");
          } else {
            setState("off");
          }
        }
      } catch {
        if (!cancelled) setState("off");
      }
    }, 0);

    const onSync = (e: Event) => {
      const next = (e as CustomEvent<State>).detail;
      if (next) {
        setState(next);
        if (next === "off") {
          setWasAlreadyOn(false);
          setDismissed(false);
        }
      }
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
      setWasAlreadyOn(false);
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
      setWasAlreadyOn(false);
      setDismissed(false);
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
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      setMsg(
        data.ok
          ? "Test notification sent!"
          : data.error || "No active subscription found — try disabling and re-enabling.",
      );
    } catch {
      setMsg("Couldn't send test notification.");
    } finally {
      setBusy(false);
    }
  }

  if (variant === "banner") {
    if (dismissed || state === "unsupported") return null;
    if (state === "on" && wasAlreadyOn) return null;

    const isOn = state === "on";
    const isDenied = state === "denied";
    return (
      <div
        role="region"
        aria-label="Push notifications setup"
        className={`border-2 px-4 py-3 text-sm shadow-pixel ${
          isOn
            ? "border-emerald-600/80 bg-emerald-500/10"
            : isDenied
              ? "border-signal/80 bg-signal/10"
              : "border-acm bg-acm/10"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-semibold text-title">
              {isOn
                ? "✓ Push notifications enabled on this device"
                : bannerTitle || "📱 Enable mobile & browser push notifications"}
            </p>
            {state === "ios-install" && (
              <p className="text-xs text-ink/80">
                On iPhone/iPad: tap <strong>Share → Add to Home Screen</strong>, then open PXL Arena from your Home Screen to enable push alerts.
              </p>
            )}
            {state === "denied" && (
              <p className="text-xs text-ink/80">
                Notifications are blocked for this site in your browser settings. Re-allow them there to enable push alerts.
              </p>
            )}
            {state === "off" && (
              <p className="text-xs text-ink/80">
                {bannerDescription ||
                  "Get Arena alerts on your phone even when your screen is locked or the browser is closed."}
              </p>
            )}
            {isOn && (
              <p className="text-xs text-ink/80">
                Active on this device. Send a quick test alert or dismiss this banner.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {state === "off" && (
              <button
                type="button"
                onClick={enable}
                disabled={busy}
                className="inline-flex items-center justify-center border-2 border-line bg-acm px-3.5 py-2 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {busy ? "ENABLING…" : "ENABLE PUSH"}
              </button>
            )}
            {(state === "ios-install" || state === "denied") && (
              <button
                type="button"
                onClick={() => setDismissed(true)}
                className="inline-flex items-center justify-center border-2 border-line/60 bg-panel px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line"
              >
                DISMISS ✕
              </button>
            )}
            {isOn && (
              <>
                <button
                  type="button"
                  onClick={sendTest}
                  disabled={busy}
                  className="inline-flex items-center justify-center border-2 border-line/60 bg-panel px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line disabled:opacity-50"
                >
                  SEND TEST
                </button>
                <button
                  type="button"
                  onClick={disable}
                  disabled={busy}
                  className="inline-flex items-center justify-center border-2 border-signal/70 bg-panel px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-signal hover:bg-signal/10 disabled:opacity-50"
                >
                  DISABLE
                </button>
                <button
                  type="button"
                  onClick={() => setDismissed(true)}
                  className="inline-flex items-center justify-center border-2 border-line bg-panel px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-title hover:bg-surface"
                >
                  DISMISS ✕
                </button>
              </>
            )}
          </div>
        </div>
        {msg && <p className="mt-2 text-xs font-medium text-acm-dark">{msg}</p>}
      </div>
    );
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
