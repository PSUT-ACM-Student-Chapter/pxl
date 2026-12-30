import type { Metadata } from "next";
import Link from "next/link";
import { ConfirmButton } from "@/components/ConfirmButton";
import { OpenInIdeLink } from "@/components/OpenInIdeLink";
import { PostHogTrackMount } from "@/components/PostHogTrackMount";
import { Pxl } from "@pxl/ui/pxl";
import { Badge, ButtonLink, FilterBar, Inset, PageHeader, resolveSafeHref } from "@/components/ui";
import { Window } from "@pxl/ui/window";
import { requireUser } from "@/lib/auth";
import { canManageProblemVault } from "@/lib/contest-policy";
import { listVaultProblems } from "@/lib/problem-vault";
import {
  judgingModeBadge,
  vaultDifficultyBadge,
  type VaultDifficulty,
  type VaultSourceKind,
} from "@/lib/problem-vault-rules";
import { deleteVaultProblemAction } from "./actions";
import { AddVaultProblemDialog } from "./AddVaultProblemDialog";

export const metadata: Metadata = { title: "Problem Vault · PXL Arena" };

type DiffFilter = "all" | VaultDifficulty;
type SourceFilter = "all" | VaultSourceKind;

export default async function ProblemVaultPage({
  searchParams,
}: {
  searchParams: Promise<{ difficulty?: string; source?: string; q?: string; err?: string }>;
}) {
  const [user, sp] = await Promise.all([requireUser(), searchParams]);
  const allowed = await canManageProblemVault(user);
  if (!allowed) {
    return (
      <div className="space-y-4">
        <PageHeader
          icon={<Pxl mood="idle" size={56} />}
          title="Problem Vault"
          subtitle="Organizer-only problem bank for Polygon packages, Codeforces problems, and external links."
          actions={
            <ButtonLink href="/contests" variant="secondary" size="sm">
              ← Back to Contests
            </ButtonLink>
          }
        />
        <Window title="Access Required">
          <p className="text-sm text-ink/80">
            Only members with Problem Vault management access can open the Problem Vault.
          </p>
        </Window>
      </div>
    );
  }

  const diff: DiffFilter =
    sp.difficulty === "easy" || sp.difficulty === "medium" || sp.difficulty === "hard" ? sp.difficulty : "all";
  const source: SourceFilter =
    sp.source === "polygon" || sp.source === "codeforces" || sp.source === "link" ? sp.source : "all";
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const errMsg = typeof sp.err === "string" ? sp.err.trim().slice(0, 240) : "";

  const items = await listVaultProblems({
    difficulty: diff,
    sourceKind: source,
    search: q,
    limit: 120,
  });

  function buildHref(next: { difficulty?: DiffFilter; source?: SourceFilter }) {
    const d = next.difficulty ?? diff;
    const s = next.source ?? source;
    const p = new URLSearchParams();
    if (d !== "all") p.set("difficulty", d);
    if (s !== "all") p.set("source", s);
    if (q) p.set("q", q);
    const qs = p.toString();
    return qs ? `/contests/vault?${qs}` : "/contests/vault";
  }

  const pillCls = (active: boolean) =>
    `inline-flex min-h-8 items-center rounded-[2px] border-2 px-2.5 py-1 font-mono text-xs font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11 ${
      active
        ? "border-control bg-acm text-white"
        : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
    }`;

  const isFiltered = diff !== "all" || source !== "all" || q.length > 0;

  return (
    <div className="space-y-6">
      {isFiltered && (
        <PostHogTrackMount
          key={`${diff}:${source}:${q}`}
          event="contest_action"
          properties={{ action: "filter_vault", contest_kind: "vault" }}
        />
      )}
      <PageHeader
        icon={<Pxl mood="happy" size={56} />}
        title="Problem Vault"
        subtitle="Import Polygon packages, Codeforces IDs, or external links once — tag by Easy/Medium/Hard and reuse safely across contests."
        actions={
          <>
            <ButtonLink href="/contests" variant="ghost" size="sm">
              ← All Contests
            </ButtonLink>
            <AddVaultProblemDialog />
          </>
        }
      />

      {errMsg && (
        <Inset tone="danger" role="alert" className="text-xs font-medium">
          {errMsg}
        </Inset>
      )}

      <Window title={`Problems (${items.length})`}>
        <FilterBar className="mb-4 items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Filter by difficulty" className="flex flex-wrap items-center gap-1">
              {(["all", "easy", "medium", "hard"] as const).map((d) => (
                <Link key={d} href={buildHref({ difficulty: d })} aria-current={d === diff ? "page" : undefined} className={pillCls(d === diff)}>
                  {d === "all" ? "All tiers" : d.toUpperCase()}
                </Link>
              ))}
            </div>
            <div role="group" aria-label="Filter by source" className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: "all", label: "All sources" },
                  { id: "polygon", label: "Polygon" },
                  { id: "codeforces", label: "Codeforces" },
                  { id: "link", label: "Links" },
                ] as const
              ).map((s) => (
                <Link key={s.id} href={buildHref({ source: s.id })} aria-current={s.id === source ? "page" : undefined} className={pillCls(s.id === source)}>
                  {s.label}
                </Link>
              ))}
            </div>
          </div>

          <form method="get" action="/contests/vault" className="flex w-full items-center gap-1.5 sm:w-auto">
            {diff !== "all" && <input type="hidden" name="difficulty" value={diff} />}
            {source !== "all" && <input type="hidden" name="source" value={source} />}
            <input
              type="search"
              name="q"
              defaultValue={q}
              aria-label="Search vault problems"
              placeholder="Search title or topic…"
              className="min-h-8 min-w-0 flex-1 rounded-[2px] border-2 border-control bg-surface px-2.5 py-1 text-xs text-ink placeholder:text-ink/50 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber sm:w-48 sm:flex-initial pointer-coarse:min-h-11"
            />
            <button
              type="submit"
              className="min-h-8 shrink-0 rounded-[2px] border-2 border-control bg-subtle px-2.5 py-1 text-xs font-semibold text-ink hover:bg-surface focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
            >
              Find
            </button>
          </form>
        </FilterBar>

        {items.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink/75">
            No problems in the vault match these filters yet. Click <strong>+ Add Problem</strong> to import from Polygon, Codeforces, or a link.
          </p>
        ) : (
          <ul className="divide-y divide-line-soft">
            {items.map((item) => {
              const diffB = vaultDifficultyBadge(item.difficulty);
              const judgeB = judgingModeBadge(item.judgingMode);
              const safeUrl = item.problemUrl ? resolveSafeHref(item.problemUrl) : null;
              return (
                <li key={item.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-title">{item.title}</span>
                      <Badge tone={diffB.tone}>{diffB.label}</Badge>
                      <Badge tone={judgeB.tone}>{judgeB.label}</Badge>
                      {item.cfRating != null && <Badge tone="neutral">{item.cfRating}</Badge>}
                      {item.topics.slice(0, 3).map((t) => (
                        <Badge key={t} tone="neutral">
                          {t}
                        </Badge>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-ink/70">
                      {item.sourceKind === "polygon" && (
                        <span>
                          {item.timeLimitMs}ms · {item.memoryLimitMb}MB
                          {item.polygonProblemId ? ` · Polygon #${item.polygonProblemId}` : ""}
                        </span>
                      )}
                      {item.problemKey && item.sourceKind === "codeforces" && <span className="font-mono">{item.problemKey}</span>}
                      {item.usages.length > 0 ? (
                        <Badge tone="warning">
                          Used in {item.usages.length} event{item.usages.length === 1 ? "" : "s"}:{" "}
                          {item.usages.slice(0, 2).map((u) => u.targetTitle).join(", ")}
                          {item.usages.length > 2 ? ` +${item.usages.length - 2}` : ""}
                        </Badge>
                      ) : (
                        <span>Unused</span>
                      )}
                      {item.notes && <span className="italic text-ink/60">— {item.notes}</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <OpenInIdeLink
                      problem={{
                        source: "vault",
                        key: item.problemKey ? item.problemKey.replace("-", "") : `vault-${item.id}`,
                        label: item.title,
                        url: safeUrl?.external ? safeUrl.href : undefined,
                        isPrivate: item.sourceKind === "polygon" || !item.problemKey,
                      }}
                      sourcePage="vault"
                    />
                    {item.statementPdfHash && (
                      <ButtonLink href={`/api/vault/${item.id}/statement`} external variant="secondary" size="sm">
                        Statement PDF ↗
                      </ButtonLink>
                    )}
                    {safeUrl && (
                      <ButtonLink href={safeUrl.href} external={safeUrl.external} variant="secondary" size="sm">
                        Open ↗
                      </ButtonLink>
                    )}
                    <form action={deleteVaultProblemAction}>
                      <input type="hidden" name="vaultProblemId" value={item.id} />
                      <ConfirmButton
                        message={
                          item.judgingMode === "native"
                            ? `Remove "${item.title}" from the Problem Vault? Native problems still attached to a tournament cannot be deleted.`
                            : `Remove "${item.title}" from the Problem Vault? Already-attached contest copies are kept.`
                        }
                      >
                        Remove
                      </ConfirmButton>
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Window>
    </div>
  );
}
