"use client";

import { useMemo, useState } from "react";
import { Badge, Button, ButtonLink } from "@/components/ui";
import {
  MINIDIV_POLYGON_MAX_PROBLEMS,
  MINIDIV_POLYGON_MIN_PROBLEMS,
  pickBalancedVaultProblems,
  type MinidivVaultPickerItem,
} from "@/lib/minidiv-polygon-rules";
import { vaultDifficultyBadge } from "@/lib/problem-vault-rules";

/**
 * Calm, reusable Polygon Problem Vault picker for Mini Div creation and lobby editing.
 * Emits ordered hidden `vaultProblemId` inputs (A, B, C…) for direct FormData submission.
 */
export function MinidivVaultPicker({
  problems,
  initialIds = [],
  canManageVault = false,
  inputName = "vaultProblemId",
  onChange,
}: {
  problems: readonly MinidivVaultPickerItem[];
  initialIds?: readonly string[];
  canManageVault?: boolean;
  inputName?: string;
  onChange?: (ids: string[]) => void;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    initialIds.filter((id) => problems.some((p) => p.id === id)).slice(0, MINIDIV_POLYGON_MAX_PROBLEMS),
  );
  const [query, setQuery] = useState("");
  const [unusedOnly, setUnusedOnly] = useState(false);

  const byId = useMemo(() => new Map(problems.map((p) => [p.id, p])), [problems]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  function update(next: string[]) {
    setSelectedIds(next);
    onChange?.(next);
  }

  function toggleProblem(id: string) {
    if (selectedSet.has(id)) {
      update(selectedIds.filter((x) => x !== id));
      return;
    }
    if (selectedIds.length >= MINIDIV_POLYGON_MAX_PROBLEMS) return;
    update([...selectedIds, id]);
  }

  function moveProblem(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= selectedIds.length) return;
    const next = [...selectedIds];
    [next[index], next[target]] = [next[target], next[index]];
    update(next);
  }

  function autoFillBalanced() {
    const pool = unusedOnly ? problems.filter((p) => p.usageCount === 0) : problems;
    const source = pool.length >= MINIDIV_POLYGON_MIN_PROBLEMS ? pool : problems;
    const picked = pickBalancedVaultProblems(source, Math.min(5, source.length));
    update(picked.map((p) => p.id));
  }

  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      problems.filter((p) => {
        if (unusedOnly && p.usageCount > 0) return false;
        if (!q) return true;
        return p.title.toLowerCase().includes(q) || p.topics.some((t) => t.toLowerCase().includes(q));
      }),
    [problems, unusedOnly, q],
  );

  if (problems.length < MINIDIV_POLYGON_MIN_PROBLEMS) {
    return (
      <div className="space-y-2 rounded-[2px] border border-line-soft bg-subtle/60 p-3 text-xs text-ink/85">
        <p>
          {problems.length === 0
            ? "No native Polygon packages are in the Problem Vault yet."
            : `Only ${problems.length} native Polygon package is in the Problem Vault — at least ${MINIDIV_POLYGON_MIN_PROBLEMS} are needed to start a Polygon Mini Div.`}
        </p>
        {canManageVault && (
          <ButtonLink href="/contests/vault" variant="secondary" size="sm">
            Open Problem Vault →
          </ButtonLink>
        )}
      </div>
    );
  }

  const remaining = Math.max(0, MINIDIV_POLYGON_MIN_PROBLEMS - selectedIds.length);
  const iconBtnCls =
    "min-h-7 min-w-7 rounded-[2px] border border-line-soft px-1.5 font-mono text-xs transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:opacity-35 pointer-coarse:min-h-11 pointer-coarse:min-w-11";

  return (
    <div className="space-y-2.5 rounded-[2px] border border-line-soft bg-subtle/50 p-3">
      {selectedIds.map((id) => (
        <input key={id} type="hidden" name={inputName} value={id} />
      ))}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2" aria-live="polite">
          <span className="font-mono text-xs font-semibold text-title">
            Vault Polygon Set ({selectedIds.length}/{MINIDIV_POLYGON_MAX_PROBLEMS})
          </span>
          {remaining > 0 && (
            <span className="font-mono text-xs text-ink/70">
              · Pick {remaining} more
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" variant="secondary" size="sm" onClick={autoFillBalanced}>
            Auto-fill (Easy → Hard)
          </Button>
          {selectedIds.length > 0 && (
            <Button type="button" variant="ghost" size="sm" onClick={() => update([])}>
              Clear
            </Button>
          )}
        </div>
      </div>

      {selectedIds.length > 0 && (
        <ol aria-label="Selected Polygon problems in order" className="space-y-1">
          {selectedIds.map((id, idx) => {
            const p = byId.get(id);
            if (!p) return null;
            const letter = String.fromCharCode(65 + idx);
            const diff = vaultDifficultyBadge(p.difficulty);
            return (
              <li
                key={id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-control/40 bg-surface px-2.5 py-1.5 text-xs"
              >
                <div className="flex min-w-36 flex-1 items-center gap-2">
                  <span className="grid h-5 w-5 shrink-0 place-items-center rounded-[2px] bg-navy font-mono text-xs font-bold text-paper">
                    {letter}
                  </span>
                  <span className="truncate font-semibold text-title">{p.title}</span>
                  <Badge tone={diff.tone}>{diff.label}</Badge>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Move ${p.title} up`}
                    disabled={idx === 0}
                    onClick={() => moveProblem(idx, -1)}
                    className={`${iconBtnCls} text-ink hover:bg-subtle`}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${p.title} down`}
                    disabled={idx === selectedIds.length - 1}
                    onClick={() => moveProblem(idx, 1)}
                    className={`${iconBtnCls} text-ink hover:bg-subtle`}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${p.title}`}
                    onClick={() => toggleProblem(id)}
                    className={`${iconBtnCls} text-signal hover:bg-signal/10`}
                  >
                    ×
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Filter Vault Polygon problems"
          placeholder="Search title or topic…"
          className="min-h-8 min-w-40 flex-1 rounded-[2px] border-2 border-control bg-surface px-2.5 py-1 text-xs text-ink placeholder:text-ink/50 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
        />
        <label className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 text-xs text-ink/80 pointer-coarse:min-h-11">
          <input
            type="checkbox"
            checked={unusedOnly}
            onChange={(e) => setUnusedOnly(e.target.checked)}
            className="h-4 w-4 accent-acm"
          />
          <span>Unused only</span>
        </label>
      </div>

      <ul className="max-h-48 space-y-1 overflow-y-auto pr-0.5">
        {filtered.length === 0 ? (
          <li className="py-3 text-center text-xs text-ink/70">No Vault Polygon problems match your filter.</li>
        ) : (
          filtered.map((p) => {
            const checked = selectedSet.has(p.id);
            const atLimit = !checked && selectedIds.length >= MINIDIV_POLYGON_MAX_PROBLEMS;
            const diff = vaultDifficultyBadge(p.difficulty);
            return (
              <li key={p.id}>
                <label
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-[2px] border px-2.5 py-1.5 text-xs transition-colors pointer-coarse:min-h-11 ${
                    checked
                      ? "border-acm bg-acm/10"
                      : atLimit
                        ? "cursor-not-allowed border-line-soft bg-surface/60 opacity-55"
                        : "border-line-soft bg-surface hover:border-control"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={atLimit}
                      onChange={() => toggleProblem(p.id)}
                      className="h-4 w-4 shrink-0 accent-acm"
                    />
                    <span className="truncate font-semibold text-title">{p.title}</span>
                    <Badge tone={diff.tone}>{diff.label}</Badge>
                  </span>
                  <span className="shrink-0 font-mono text-xs text-ink/70">
                    {p.usageCount === 0 ? "Unused" : `Used (${p.usageCount})`}
                  </span>
                </label>
              </li>
            );
          })
        )}
      </ul>

      <p className="text-xs text-ink/70">
        Pick {MINIDIV_POLYGON_MIN_PROBLEMS}–{MINIDIV_POLYGON_MAX_PROBLEMS} problems. Titles and statements stay hidden from players until the round starts.
      </p>
    </div>
  );
}
