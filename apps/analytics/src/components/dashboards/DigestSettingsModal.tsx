"use client";

import { useRef, useState } from "react";
import { useModalA11y } from "@/components/useModalA11y";
import type { DashboardDigestConfig } from "@/lib/dashboards";

const DAY_OF_WEEK_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export function DigestSettingsModal({
  open,
  slug,
  initial,
  onClose,
  onUpdated,
}: {
  open: boolean;
  slug: string;
  initial: DashboardDigestConfig;
  onClose: () => void;
  onUpdated: (next: DashboardDigestConfig) => void;
}) {
  const dialogRef = useRef<HTMLFormElement>(null);

  const [enabled, setEnabled] = useState(initial.digestEnabled);
  const [dayOfWeek, setDayOfWeek] = useState(initial.digestDayOfWeek);
  const [hourUtc, setHourUtc] = useState(initial.digestHourUtc);
  const [maskedUrl, setMaskedUrl] = useState<string | null>(initial.maskedWebhookUrl);
  const [newWebhookUrl, setNewWebhookUrl] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const busy = saving || testing;
  const safeClose = () => {
    if (!busy) onClose();
  };
  useModalA11y(open, dialogRef, safeClose);

  if (!open) return null;

  const hasUnsavedWebhook = newWebhookUrl.trim().length > 0;

  const handleSave = async (e: React.FormEvent, clearWebhook = false) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/dashboards/${encodeURIComponent(slug)}/digest`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          digestEnabled: clearWebhook ? false : enabled,
          digestDayOfWeek: dayOfWeek,
          digestHourUtc: hourUtc,
          ...(clearWebhook
            ? { clearWebhook: true }
            : newWebhookUrl.trim()
              ? { discordWebhookUrl: newWebhookUrl.trim() }
              : {}),
        }),
      });
      const json = (await res.json()) as {
        digestEnabled?: boolean;
        digestDayOfWeek?: number;
        digestHourUtc?: number;
        maskedWebhookUrl?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Failed to save digest settings.");
        return;
      }
      const next: DashboardDigestConfig = {
        digestEnabled: Boolean(json.digestEnabled),
        digestDayOfWeek: json.digestDayOfWeek ?? dayOfWeek,
        digestHourUtc: json.digestHourUtc ?? hourUtc,
        maskedWebhookUrl: json.maskedWebhookUrl ?? null,
        lastDigestAt: initial.lastDigestAt,
      };
      setEnabled(next.digestEnabled);
      setMaskedUrl(next.maskedWebhookUrl);
      setNewWebhookUrl("");
      setConfirmRemove(false);
      onUpdated(next);
      setNotice(clearWebhook ? "Saved Discord webhook removed." : "Digest settings saved.");
    } catch {
      setError("Network error while saving digest settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async () => {
    setTesting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/dashboards/${encodeURIComponent(slug)}/digest/test`, {
        method: "POST",
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setError(json.error ?? "Could not send test digest.");
        return;
      }
      setNotice("Test digest sent to your Discord channel.");
    } catch {
      setError("Network error while sending test digest.");
    } finally {
      setTesting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="digest-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) safeClose();
      }}
    >
      <form
        ref={dialogRef}
        tabIndex={-1}
        onSubmit={(e) => void handleSave(e, false)}
        className="panel flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between border-b-2 border-line bg-navy px-5 py-3.5 text-paper">
          <h2 id="digest-modal-title" className="text-sm font-bold">
            Weekly Discord Digest
          </h2>
          <button
            type="button"
            onClick={safeClose}
            disabled={busy}
            aria-label="Close modal"
            className="grid h-8 w-8 cursor-pointer place-items-center border border-paper/40 text-sm hover:bg-paper/15 disabled:cursor-not-allowed disabled:opacity-50"
          >
            ×
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <p className="text-xs leading-relaxed text-ink/80">
            Post a compact weekly summary embed of this dashboard&apos;s top metrics to a chapter Discord channel. Zero student personal data is included.
          </p>

          {error && (
            <div role="alert" className="border-2 border-signal bg-signal/10 p-3 text-xs text-title">
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className="border-2 border-line bg-phosphor/15 p-3 text-xs font-medium text-title">
              {notice}
            </div>
          )}

          <div className="space-y-2 border border-line-soft bg-surface p-3.5">
            <label htmlFor="dg-webhook" className="block text-xs font-semibold text-title">
              Discord Channel Webhook URL
            </label>
            {maskedUrl && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-subtle px-2.5 py-1.5 text-[11px]">
                <code className="min-w-0 break-all font-mono text-title">{maskedUrl}</code>
                {!confirmRemove ? (
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(true)}
                    disabled={busy}
                    className="shrink-0 cursor-pointer font-semibold text-title underline hover:text-acm-dark disabled:opacity-50"
                  >
                    Remove
                  </button>
                ) : (
                  <span className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => void handleSave(e, true)}
                      disabled={busy}
                      className="btn btn-danger min-h-7 px-2 py-0.5 text-[11px]"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(false)}
                      disabled={busy}
                      className="cursor-pointer px-1 text-[11px] text-title hover:underline"
                    >
                      Cancel
                    </button>
                  </span>
                )}
              </div>
            )}
            <input
              id="dg-webhook"
              type="url"
              value={newWebhookUrl}
              onChange={(e) => setNewWebhookUrl(e.target.value)}
              className="field font-mono text-xs"
              placeholder={
                maskedUrl
                  ? "Paste a new webhook URL to replace the saved one"
                  : "https://discord.com/api/webhooks/..."
              }
            />
            <p className="text-[11px] text-ink/65">
              Only official <code className="font-mono">https://discord.com/api/webhooks/...</code> URLs are accepted. The secret token is masked after saving.
            </p>
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-title">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 accent-acm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm"
            />
            <span>Enable scheduled weekly digest</span>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="dg-day" className="block text-xs font-semibold text-title">
                Day of Week (UTC)
              </label>
              <select
                id="dg-day"
                value={dayOfWeek}
                onChange={(e) => setDayOfWeek(Number(e.target.value))}
                className="field mt-1"
              >
                {DAY_OF_WEEK_LABELS.map((label, idx) => (
                  <option key={label} value={idx}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="dg-hour" className="block text-xs font-semibold text-title">
                Send Hour (UTC)
              </label>
              <select
                id="dg-hour"
                value={hourUtc}
                onChange={(e) => setHourUtc(Number(e.target.value))}
                className="field mt-1"
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, "0")}:00 UTC
                  </option>
                ))}
              </select>
            </div>
          </div>

          {initial.lastDigestAt && (
            <p className="text-[11px] text-ink/65">
              Last scheduled digest sent: {new Date(initial.lastDigestAt).toLocaleString()}
            </p>
          )}
        </div>

        <div className="space-y-2 border-t-2 border-line bg-panel px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => void handleSendTest()}
              disabled={busy || !maskedUrl || hasUnsavedWebhook}
              className="btn btn-ghost text-xs"
            >
              {testing ? "Sending…" : "Send Test Digest"}
            </button>

            <div className="flex items-center gap-2">
              <button type="button" onClick={safeClose} disabled={busy} className="btn btn-ghost text-xs">
                Close
              </button>
              <button type="submit" disabled={busy} className="btn text-xs">
                {saving ? "Saving…" : "Save Settings"}
              </button>
            </div>
          </div>
          {(!maskedUrl || hasUnsavedWebhook) && (
            <p className="text-[11px] text-ink/70">
              {hasUnsavedWebhook
                ? "Click Save Settings first before testing the new webhook URL."
                : "Save a Discord webhook URL to enable test sends."}
            </p>
          )}
        </div>
      </form>
    </div>
  );
}
