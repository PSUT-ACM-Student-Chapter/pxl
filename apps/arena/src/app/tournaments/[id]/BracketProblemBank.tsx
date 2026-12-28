"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SubmitButton } from "@/components/SubmitButton";
import { Badge, Button, ButtonLink, Inset, resolveSafeHref } from "@/components/ui";
import { Window } from "@/components/Window";
import {
  judgingModeBadge,
  parseVaultOrTournamentProblemLink,
  type VaultDifficulty,
  type VaultJudgingMode,
  type VaultSourceKind,
} from "@/lib/problem-vault-rules";
import { tierLabelFor, type TournamentDifficulty } from "@/lib/tournament-engine";
import type { TournamentView } from "@/lib/tournaments";
import { attachVaultProblemAction } from "@/app/contests/vault/actions";
import { addProblemAction, removeProblemAction } from "../actions";

export type VaultPickerItem = {
  id: string;
  title: string;
  sourceKind: VaultSourceKind;
  judgingMode: VaultJudgingMode;
  difficulty: VaultDifficulty;
  topics: string[];
  usageCount: number;
};

const TIERS: {
  id: TournamentDifficulty;
  emoji: string;
  ring: string;
  headerBg: string;
}[] = [
  { id: "easy", emoji: "🟢", ring: "border-phosphor", headerBg: "bg-phosphor/20" },
  { id: "medium", emoji: "🟡", ring: "border-amber", headerBg: "bg-amber/25" },
  { id: "hard", emoji: "🔴", ring: "border-signal", headerBg: "bg-signal/20" },
];

export function BracketProblemBank({
  view,
  vaultProblems = [],
  canAccessVault = false,
  canManageVault = canAccessVault,
}: {
  view: TournamentView;
  vaultProblems?: VaultPickerItem[];
  canAccessVault?: boolean;
  canManageVault?: boolean;
}) {
  const router = useRouter();
  const t = view.tournament;
  const tierCfg = t.tierConfig;
  const labelOf = (id: TournamentDifficulty) => tierLabelFor(id, tierCfg);
  const [tier, setTier] = useState<TournamentDifficulty>("easy");
  const [raw, setRaw] = useState("");
  const [customName, setCustomName] = useState("");
  const [vaultQuery, setVaultQuery] = useState("");
  const [vaultOnlyTier, setVaultOnlyTier] = useState(true);
  const [vaultMsg, setVaultMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();

  const lines = raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const parsedList = lines.map((l) => ({ raw: l, parsed: parseVaultOrTournamentProblemLink(l) }));
  const validCount = parsedList.filter((x) => x.parsed).length;
  const invalidCount = parsedList.length - validCount;

  const attachedVaultIds = new Set(view.pool.map((p) => p.vaultProblemId).filter((x): x is string => Boolean(x)));
  const q = vaultQuery.trim().toLowerCase();
  const filteredVault = vaultProblems.filter((vp) => {
    if (attachedVaultIds.has(vp.id)) return false;
    if (vaultOnlyTier && vp.difficulty !== tier) return false;
    if (!q) return true;
    return vp.title.toLowerCase().includes(q) || vp.topics.some((tag) => tag.includes(q));
  });

  const tierRange = (id: TournamentDifficulty) => {
    if (id === "easy") return `avg < ${t.easyMaxRating}`;
    if (id === "medium") return `${t.easyMaxRating}–${t.mediumMaxRating - 1}`;
    return `avg ≥ ${t.mediumMaxRating}`;
  };

  return (
    <div className="space-y-6">
      <Window title={`ADD_PROBLEMS · ${t.title.toUpperCase()}`}>
        <div className="space-y-5">
          {/* Step 1: Choose Tier */}
          <div className="space-y-2">
            <div className="font-pixel text-[10px] text-title">1. CHOOSE DIFFICULTY TIER</div>
            <div className="grid gap-2 sm:grid-cols-3">
              {TIERS.map((item) => {
                const active = tier === item.id;
                const count = view.pool.filter((p) => p.difficulty === item.id && !p.usedInMatchId).length;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTier(item.id)}
                    aria-pressed={active}
                    className={`flex min-h-11 items-center justify-between border-2 px-3 py-2 text-left transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                      active
                        ? `${item.ring} ${item.headerBg} shadow-[3px_3px_0_0_var(--color-shadow)]`
                        : "border-line-soft bg-surface hover:border-control"
                    }`}
                  >
                    <div>
                      <div className="font-pixel text-[10px] uppercase">
                        {item.emoji} {labelOf(item.id)}
                      </div>
                      <div className="mt-0.5 text-xs text-ink/75">Players {tierRange(item.id)}</div>
                    </div>
                    <span className="border border-line-soft bg-panel px-2 py-0.5 font-mono text-xs font-semibold">
                      {count} fresh
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2A: Pick from Problem Vault (policy-gated) */}
          {canAccessVault && (
            <div className="space-y-2.5 rounded-[2px] border border-line-soft bg-subtle/60 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-pixel text-[10px] text-title">2A. PICK FROM PROBLEM VAULT (POLYGON · CF · LINKS)</div>
                  <p className="text-xs text-ink/70">
                    Attach Polygon packages for instant native PXL Worker judging, or reuse tagged club problems.
                  </p>
                </div>
                {canManageVault && (
                  <ButtonLink href="/contests/vault" variant="secondary" size="sm">
                    Open Problem Vault ↗
                  </ButtonLink>
                )}
              </div>

              {vaultProblems.length > 0 ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="search"
                      value={vaultQuery}
                      onChange={(e) => setVaultQuery(e.target.value)}
                      aria-label="Filter Problem Vault"
                      placeholder="Filter vault by title or topic…"
                      className="min-h-8 w-full rounded-[2px] border-2 border-control bg-surface px-2.5 py-1 text-xs text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber sm:w-56 pointer-coarse:min-h-11"
                    />
                    <label className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 text-xs text-ink/80 pointer-coarse:min-h-11">
                      <input
                        type="checkbox"
                        checked={vaultOnlyTier}
                        onChange={(e) => setVaultOnlyTier(e.target.checked)}
                        className="h-4 w-4 accent-acm focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                      />
                      <span>Only {labelOf(tier)} ({tier}) vault problems</span>
                    </label>
                  </div>

                  {vaultMsg && (
                    <Inset
                      tone={vaultMsg.kind === "error" ? "danger" : "success"}
                      role={vaultMsg.kind === "error" ? "alert" : "status"}
                      className="text-xs"
                    >
                      {vaultMsg.text}
                    </Inset>
                  )}

                  {filteredVault.length === 0 ? (
                    <p className="text-xs text-ink/65">
                      No matching unattached vault problems{vaultOnlyTier ? ` in ${labelOf(tier)}` : ""}.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      <ul className="max-h-56 divide-y divide-line-soft overflow-y-auto rounded-[2px] border border-line-soft bg-surface">
                        {filteredVault.slice(0, 20).map((vp) => {
                          const judgeB = judgingModeBadge(vp.judgingMode);
                          return (
                            <li key={vp.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-title">{vp.title}</span>
                                  <Badge tone={judgeB.tone}>{judgeB.label}</Badge>
                                  {vp.usageCount > 0 && (
                                    <Badge tone="warning">
                                      Used ×{vp.usageCount}
                                    </Badge>
                                  )}
                                </div>
                              </div>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={pending}
                                onClick={() => {
                                  setVaultMsg(null);
                                  const fd = new FormData();
                                  fd.set("tournamentId", t.id);
                                  fd.set("vaultProblemId", vp.id);
                                  fd.set("difficulty", tier);
                                  start(async () => {
                                    const res = await attachVaultProblemAction(fd);
                                    if (!res.ok) {
                                      setVaultMsg({ kind: "error", text: res.error });
                                      return;
                                    }
                                    setVaultMsg({ kind: "ok", text: `Added "${vp.title}" to ${labelOf(tier)} bank.` });
                                    router.refresh();
                                  });
                                }}
                              >
                                + Add as {labelOf(tier)}
                              </Button>
                            </li>
                          );
                        })}
                      </ul>
                      {filteredVault.length > 20 && (
                        <p className="text-[11px] text-ink/65">
                          Showing first 20 of {filteredVault.length} matching problems — refine the search filter to narrow down.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-ink/70">
                  Your Problem Vault is empty. Open the Problem Vault to import Polygon ZIP/API packages or reusable links.
                </p>
              )}
            </div>
          )}

          {/* Step 2B: Quick Paste Links / IDs */}
          <form action={addProblemAction} className="space-y-3 border-t border-line-soft pt-4">
            <input type="hidden" name="tournamentId" value={t.id} />
            <input type="hidden" name="difficulty" value={tier} />

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="bank-input" className="font-pixel text-[10px] text-title">
                  2B. QUICK PASTE CODEFORCES OR EXTERNAL LINKS
                </label>
                <span className="text-xs text-ink/70">
                  CF IDs/URLs (CF Polling) or any public https:// link (Manual Judge), one per line
                </span>
              </div>
              <textarea
                id="bank-input"
                name="problem"
                rows={3}
                required
                value={raw}
                onChange={(e) => setRaw(e.target.value)}
                placeholder={"1950C\nhttps://codeforces.com/gym/104114/problem/K\nhttps://atcoder.jp/contests/abc350/tasks/abc350_c"}
                className="w-full rounded-[2px] border-2 border-control bg-surface px-3 py-2 font-mono text-sm text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
              />

              {parsedList.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {validCount > 0 && (
                    <Badge tone="success">
                      ✔ {validCount} ready as {labelOf(tier)}
                    </Badge>
                  )}
                  {invalidCount > 0 && (
                    <Badge tone="danger">
                      ✕ {invalidCount} unrecognized
                    </Badge>
                  )}
                  {parsedList.slice(0, 4).map(
                    (x, idx) =>
                      x.parsed && (
                        <Badge key={idx} tone={judgingModeBadge(x.parsed.judgingMode).tone}>
                          {x.parsed.suggestedTitle} · {judgingModeBadge(x.parsed.judgingMode).label}
                        </Badge>
                      ),
                  )}
                </div>
              )}
            </div>

            {lines.length <= 1 && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-ink/80">Optional custom title</span>
                  <input
                    name="name"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="Leave blank to auto-fill"
                    className="min-h-8 w-full rounded-[2px] border-2 border-control bg-surface px-3 py-1.5 text-sm text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-ink/80">Optional estimated rating</span>
                  <input
                    name="cfRating"
                    type="number"
                    step={100}
                    placeholder="e.g. 1000"
                    className="min-h-8 w-full rounded-[2px] border-2 border-control bg-surface px-3 py-1.5 text-sm text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
                  />
                </label>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-xs text-ink/70">
                {tierCfg.problemRule === "round_escalating"
                  ? "Problems escalate by round (early rounds Easy → Final Hard) and never repeat within the bracket."
                  : "Problems are drawn randomly by match tier and never repeat within the bracket."}
              </span>
              <SubmitButton pendingText="ADDING…">+ ADD TO {labelOf(tier).toUpperCase()} BANK</SubmitButton>
            </div>
          </form>
        </div>
      </Window>

      {/* 3-Column Easy / Medium / Hard Board */}
      <div className="grid gap-4 lg:grid-cols-3">
        {TIERS.map((col) => {
          const items = view.pool.filter((p) => p.difficulty === col.id);
          const fresh = items.filter((p) => !p.usedInMatchId).length;
          const colLabel = labelOf(col.id);
          return (
            <div key={col.id} className="flex flex-col border-2 border-line bg-panel shadow-[3px_3px_0_0_var(--color-shadow)]">
              <div className={`flex items-center justify-between border-b-2 border-line px-3 py-2.5 ${col.headerBg}`}>
                <div>
                  <div className="font-pixel text-xs uppercase">
                    {col.emoji} {colLabel}
                  </div>
                  <div className="text-[11px] text-ink/75">{tierRange(col.id)}</div>
                </div>
                <span className="border-2 border-line bg-surface px-2 py-0.5 font-mono text-xs font-bold">
                  {fresh}/{items.length}
                </span>
              </div>

              <div className="flex-1 space-y-2 p-3">
                {items.length === 0 ? (
                  <div className="border-2 border-dashed border-line-soft p-4 text-center text-xs text-ink/65">
                    No {colLabel.toLowerCase()} problems yet.
                    {t.cfFallback && (
                      <div className="mt-1 text-[11px]">
                        (Falls back to CF ~{col.id === "easy" ? t.easyTargetRating : col.id === "medium" ? t.mediumTargetRating : t.hardTargetRating})
                      </div>
                    )}
                  </div>
                ) : (
                  items.map((p) => {
                    const judgeB = judgingModeBadge(p.judgingMode ?? "cf_poll");
                    const safeUrl = resolveSafeHref(p.problemUrl);
                    return (
                      <div
                        key={p.id}
                        className={`flex items-start justify-between gap-2 border-2 border-line-soft bg-surface p-2.5 text-xs ${
                          p.usedInMatchId ? "opacity-55" : ""
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          {safeUrl ? (
                            <a
                              href={safeUrl.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block truncate font-semibold text-title hover:underline"
                              title={p.problemName}
                            >
                              {p.problemName}
                            </a>
                          ) : (
                            <span className="block truncate font-semibold text-title" title={p.problemName}>
                              {p.problemName}
                            </span>
                          )}
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge tone={judgeB.tone}>{judgeB.label}</Badge>
                            {p.cfRating != null && <Badge tone="neutral">{p.cfRating}</Badge>}
                            {p.usedInMatchId && <Badge tone="danger">USED</Badge>}
                          </div>
                        </div>
                        {!p.usedInMatchId && (
                          <form action={removeProblemAction}>
                            <input type="hidden" name="tournamentId" value={t.id} />
                            <input type="hidden" name="problemId" value={p.id} />
                            <ConfirmButton
                              message={`Remove ${p.problemName} from this bracket's problem bank?`}
                              title="REMOVE PROBLEM"
                              confirmLabel="REMOVE"
                              buttonTitle={`Remove ${p.problemName}`}
                              className="inline-flex min-h-8 min-w-8 items-center justify-center border border-line-soft font-mono text-xs hover:bg-signal hover:text-white focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                            >
                              <span aria-hidden="true">×</span>
                              <span className="sr-only">Remove {p.problemName}</span>
                            </ConfirmButton>
                          </form>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
