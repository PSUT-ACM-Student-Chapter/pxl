"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Inset } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { parseVaultOrTournamentProblemLink, type VaultDifficulty } from "@/lib/problem-vault-rules";
import { addVaultLinkAction } from "./actions";

type ImportTab = "polygon_zip" | "polygon_api" | "link";

const inputCls =
  "min-h-8 w-full rounded-[2px] border-2 border-control bg-surface px-2.5 py-1.5 text-sm text-ink placeholder:text-ink/45 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11";
const labelCls = "block space-y-1 text-xs font-medium text-ink/85";
const pillFocusCls =
  "pointer-coarse:min-h-11 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber";

export function AddVaultProblemDialog() {
  const router = useRouter();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<ImportTab>("polygon_zip");
  const [difficulty, setDifficulty] = useState<VaultDifficulty>("medium");
  const [rawLink, setRawLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const linkPreview = tab === "link" && rawLink.trim() ? parseVaultOrTournamentProblemLink(rawLink) : null;

  function handleClose() {
    if (pending) return;
    setError(null);
    setOpen(false);
  }

  return (
    <>
      <Button variant="primary" size="sm" onClick={() => { setError(null); setOpen(true); }}>
        + Add Problem
      </Button>

      <Dialog
        open={open}
        onClose={handleClose}
        title="Add to Problem Vault"
        description="Import a Polygon package (judged natively on PXL Worker), a Codeforces/Gym ID, or an external problem link."
        size="lg"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={handleClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" form={formId} variant="primary" size="sm" disabled={pending}>
              {pending ? "Importing…" : "Save to Vault"}
            </Button>
          </div>
        }
      >
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            const formEl = e.currentTarget;
            const fd = new FormData(formEl);
            fd.set("difficulty", difficulty);

            start(async () => {
              try {
                if (tab === "link") {
                  const res = await addVaultLinkAction(fd);
                  if (!res.ok) {
                    setError(res.error);
                    return;
                  }
                } else if (tab === "polygon_zip") {
                  const resp = await fetch("/api/vault/polygon", { method: "POST", body: fd });
                  const data = (await resp.json().catch(() => ({ ok: false, error: "Upload failed." }))) as {
                    ok?: boolean;
                    error?: string;
                  };
                  if (!resp.ok || !data.ok) {
                    setError(data.error ?? "Could not import package.");
                    return;
                  }
                } else {
                  const resp = await fetch("/api/vault/polygon", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      apiKey: String(fd.get("apiKey") ?? ""),
                      apiSecret: String(fd.get("apiSecret") ?? ""),
                      pin: String(fd.get("pin") ?? ""),
                      polygonProblemId: Number(fd.get("polygonProblemId") ?? 0),
                      title: String(fd.get("title") ?? ""),
                      difficulty,
                      topics: String(fd.get("topics") ?? ""),
                      notes: String(fd.get("notes") ?? ""),
                    }),
                  });
                  const data = (await resp.json().catch(() => ({ ok: false, error: "Polygon pull failed." }))) as {
                    ok?: boolean;
                    error?: string;
                  };
                  if (!resp.ok || !data.ok) {
                    setError(data.error ?? "Could not pull package from Polygon.");
                    return;
                  }
                }

                setRawLink("");
                setOpen(false);
                router.refresh();
              } catch (err) {
                setError(err instanceof Error ? err.message : "Could not save problem.");
              }
            });
          }}
          className="space-y-4"
        >
          {/* Source Selector */}
          <fieldset className="space-y-1.5">
            <legend className="text-xs font-semibold uppercase tracking-wide text-ink/70">Problem source</legend>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "polygon_zip", label: "Polygon / CDP ZIP" },
                  { id: "polygon_api", label: "Polygon API Pull" },
                  { id: "link", label: "Codeforces or Link" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => { setTab(opt.id); setError(null); }}
                  aria-pressed={tab === opt.id}
                  className={`min-h-8 rounded-[2px] border-2 px-3 py-1 text-xs font-semibold transition-colors ${pillFocusCls} ${
                    tab === opt.id
                      ? "border-control bg-acm text-white"
                      : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </fieldset>

          {/* Source-specific fields */}
          {tab === "polygon_zip" && (
            <label className={labelCls}>
              <span>Polygon Full Linux or CDP `.zip` package</span>
              <input
                type="file"
                name="file"
                accept=".zip,application/zip"
                required
                className={inputCls}
              />
              <span className="block text-xs text-ink/65">
                Stored in CAS and judged natively by PXL Worker (includes statement PDF, samples, and custom testlib checkers).
              </span>
            </label>
          )}

          {tab === "polygon_api" && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={labelCls}>
                  <span>Polygon Problem ID</span>
                  <input type="number" name="polygonProblemId" required min={1} placeholder="e.g. 345678" className={inputCls} />
                </label>
                <label className={labelCls}>
                  <span>PIN (optional)</span>
                  <input type="password" name="pin" autoComplete="off" placeholder="Only if PIN-protected" className={inputCls} />
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={labelCls}>
                  <span>Polygon API Key</span>
                  <input type="password" name="apiKey" required autoComplete="off" className={inputCls} />
                </label>
                <label className={labelCls}>
                  <span>Polygon API Secret</span>
                  <input type="password" name="apiSecret" required autoComplete="off" className={inputCls} />
                </label>
              </div>
              <p className="text-xs text-ink/65">
                Credentials are used once for this download and never saved to the database.
              </p>
            </div>
          )}

          {tab === "link" && (
            <div className="space-y-2">
              <label className={labelCls}>
                <span>Codeforces ID / URL or external https:// link</span>
                <input
                  type="text"
                  name="rawLink"
                  required
                  value={rawLink}
                  onChange={(e) => setRawLink(e.target.value)}
                  placeholder="1950C or https://atcoder.jp/contests/abc350/tasks/abc350_c"
                  className={`font-mono ${inputCls}`}
                />
              </label>
              {rawLink.trim() && (
                <p className="text-xs text-ink/75">
                  {linkPreview ? (
                    <>
                      Detected:{" "}
                      <strong>
                        {linkPreview.kind === "codeforces" ? "Codeforces · CF Polling" : "External Link · Manual Judge"}
                      </strong>
                    </>
                  ) : (
                    <span className="text-signal">Enter a Codeforces ID/URL or a public https:// URL.</span>
                  )}
                </p>
              )}
            </div>
          )}

          {/* Shared metadata */}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelCls}>
              <span>Title (optional — auto-filled if blank)</span>
              <input type="text" name="title" maxLength={120} placeholder="Auto-filled from package or CF" className={inputCls} />
            </label>

            <fieldset className="space-y-1">
              <legend className="text-xs font-medium text-ink/85">Difficulty tier</legend>
              <div className="flex flex-wrap gap-1.5">
                {(["easy", "medium", "hard"] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDifficulty(d)}
                    aria-pressed={difficulty === d}
                    className={`min-h-8 rounded-[2px] border-2 px-3 py-1 text-xs font-semibold uppercase transition-colors ${pillFocusCls} ${
                      difficulty === d
                        ? "border-control bg-acm text-white"
                        : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelCls}>
              <span>Topic tags (comma-separated, optional)</span>
              <input type="text" name="topics" placeholder="dp, graphs, greedy" className={inputCls} />
            </label>
            <label className={labelCls}>
              <span>Organizer notes (private, optional)</span>
              <input type="text" name="notes" maxLength={300} placeholder="e.g. Good for Round 2 tiebreaker" className={inputCls} />
            </label>
          </div>

          {error && (
            <Inset tone="danger" role="alert" className="text-xs font-medium text-signal">
              {error}
            </Inset>
          )}
        </form>
      </Dialog>
    </>
  );
}
