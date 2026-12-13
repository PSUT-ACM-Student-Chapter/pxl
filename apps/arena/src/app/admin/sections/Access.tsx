import Link from "next/link";
import { CopyButton } from "@/components/CopyButton";
import { dateTimeFmt, fullDateFmt } from "@/components/format";
import { PaginationLinks } from "@/components/PaginationLinks";
import { UndoForm } from "@/components/UndoToast";
import { Window } from "@/components/Window";
import { allowlistEntries, memberKindsWithUsage } from "@/lib/admin";
import { baseUrl } from "@/lib/base-url";
import { listInvitesWithStats } from "@/lib/invites";
import { paginate } from "@/lib/pagination";
import { dayKey } from "@/lib/scoring";
import { deleteAllowlistInvite, removeFromAllowlist, toggleAllowlistInvite } from "../actions";
import { AllowEditForm, AllowForm, ConfirmButton, InviteLinkForm, KindEditForm, KindForm } from "../forms";

const ALLOWLIST_PER_PAGE = 25;

const INVITE_STATUS_STYLE: Record<string, string> = {
  active: "bg-phosphor text-ink",
  revoked: "bg-signal text-white",
  expired: "bg-amber text-ink",
  full: "bg-panel text-ink/80",
};

/** The allowlist & invite links: people without a @std.psut.edu.jo email who may sign in. */
export async function Access({ kind, page = 1 }: { kind: string; page?: number }) {
  const [entries, kinds, inviteStats, base] = await Promise.all([
    allowlistEntries(),
    memberKindsWithUsage(),
    listInvitesWithStats(),
    baseUrl(),
  ]);
  const choices = kinds.filter((k) => k.slug !== "student");
  const label = (slug: string) => kinds.find((k) => k.slug === slug)?.label ?? slug;
  const shown = kind ? entries.filter((e) => e.kind === kind) : entries;
  const paged = paginate(shown, page, ALLOWLIST_PER_PAGE);
  const now = new Date();
  const pageHref = (p: number) => {
    const q = new URLSearchParams({ section: "people", tab: "access" });
    if (kind) q.set("kind", kind);
    if (p > 1) q.set("page", String(p));
    return `/admin?${q}`;
  };

  return (
    <div className="space-y-6">
      {/* Insights KPI Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="border-2 border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">ACTIVE INVITE LINKS</p>
          <p className="mt-1.5 font-pixel text-xl text-acm-dark">{inviteStats.activeCount}</p>
          <p className="mt-1 text-xs text-ink/70">{inviteStats.rows.length} total created</p>
        </div>
        <div className="border-2 border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">JOINED VIA INVITES</p>
          <p className="mt-1.5 font-pixel text-xl text-title">{inviteStats.totalRedemptions}</p>
          <p className="mt-1 text-xs text-ink/70">{inviteStats.linkedAccounts} linked Codeforces</p>
        </div>
        <div className="border-2 border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">ALLOWLISTED EMAILS</p>
          <p className="mt-1.5 font-pixel text-xl text-title">{entries.length}</p>
          <p className="mt-1 text-xs text-ink/70">{entries.filter((e) => e.joined).length} signed in</p>
        </div>
      </div>

      {/* Shareable Invite Links */}
      <Window title={`INVITE_LINKS.EXE (${inviteStats.rows.length})`}>
        <p className="mb-3 text-sm text-ink/85">
          Generate a shareable link so alumni, trainers, or visiting guests can allowlist themselves with one Google sign-in — no need to collect emails manually.
        </p>
        <InviteLinkForm kinds={choices} />

        {inviteStats.rows.length > 0 && (
          <ul className="mt-5 divide-y-2 divide-ink/10 border-t-2 border-line/20 pt-2">
            {inviteStats.rows.map((inv) => {
              const url = `${base}/invite/${inv.code}`;
              const pct = inv.maxUses ? Math.min(100, Math.round((inv.usesCount / inv.maxUses) * 100)) : null;
              return (
                <li key={inv.id} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-title">{inv.label}</span>
                        <span className={`px-1.5 py-0.5 font-pixel text-[7px] uppercase ${INVITE_STATUS_STYLE[inv.status]}`}>
                          {inv.status}
                        </span>
                        <span className="bg-sky px-1.5 py-0.5 font-pixel text-[7px] uppercase">
                          {inv.kindLabel}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink/75">
                        <span className="font-semibold text-ink">
                          {inv.maxUses ? `${inv.usesCount} / ${inv.maxUses} uses (${pct}%)` : `${inv.usesCount} uses · unlimited`}
                        </span>
                        {inv.expiresAt && <span>link until {fullDateFmt.format(inv.expiresAt)}</span>}
                        {inv.accessExpiresAt && <span>access until {fullDateFmt.format(inv.accessExpiresAt)}</span>}
                        {inv.creatorLabel && <span>by {inv.creatorLabel}</span>}
                      </div>
                      {inv.note && <p className="text-xs text-ink/75">{inv.note}</p>}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <CopyButton text={url} label="COPY LINK" />
                      <UndoForm
                        action={toggleAllowlistInvite}
                        undoAction={toggleAllowlistInvite}
                        undoFields={{ id: inv.id, revoke: inv.revokedAt ? "1" : "0" }}
                        undoMessage={inv.revokedAt ? `Reactivated invite "${inv.label}".` : `Revoked invite "${inv.label}".`}
                        undoLabel={inv.revokedAt ? "REVOKE" : "REACTIVATE"}
                      >
                        <input type="hidden" name="id" value={inv.id} />
                        <input type="hidden" name="revoke" value={inv.revokedAt ? "0" : "1"} />
                        <button className="chip">{inv.revokedAt ? "REACTIVATE" : "REVOKE"}</button>
                      </UndoForm>
                      <form action={deleteAllowlistInvite}>
                        <input type="hidden" name="id" value={inv.id} />
                        <ConfirmButton message={`Delete invite link "${inv.label}"? People who already joined keep their access.`}>
                          DELETE
                        </ConfirmButton>
                      </form>
                    </div>
                  </div>

                  {inv.redemptions.length > 0 && (
                    <details className="text-xs">
                      <summary className="cursor-pointer font-semibold text-acm-dark hover:underline">
                        View {inv.redemptions.length} redeemed account{inv.redemptions.length === 1 ? "" : "s"}
                      </summary>
                      <ul className="mt-2 divide-y divide-ink/10 border border-line/30 bg-panel/60 px-3 py-1">
                        {inv.redemptions.map((r) => (
                          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                            <span className="break-all font-medium">
                              {r.email}
                              {r.handle && (
                                <Link href={`/u/${encodeURIComponent(r.handle)}`} className="ml-2 font-semibold text-acm-dark hover:underline">
                                  @{r.handle}
                                </Link>
                              )}
                            </span>
                            <span className="text-ink/65">{dateTimeFmt.format(r.redeemedAt)}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Window>

      <Window title="ALLOW_SOMEONE.EXE">
        <p className="mb-3 text-sm">
          PSUT students sign in with their @std.psut.edu.jo Google account. Anyone else (graduates, trainers, guests from other universities…) can either use an
          invite link above or be added manually here. Need a type that isn&apos;t listed?{" "}
          <Link href="/admin?section=people&tab=kinds" className="chip align-middle">
            + CREATE A TYPE
          </Link>
        </p>
        <AllowForm kinds={choices} />
      </Window>

      <Window title={`ALLOWLIST (${entries.length})`}>
        <nav aria-label="Filter by type" className="mb-3 flex flex-wrap gap-2">
          <Link href="/admin?section=people&tab=access" aria-current={!kind ? "true" : undefined} className={`chip ${!kind ? "!bg-navy !text-paper" : ""}`}>
            ALL ({entries.length})
          </Link>
          {choices.map((k) => (
            <Link
              key={k.slug}
              href={`/admin?section=people&tab=access&kind=${k.slug}`}
              aria-current={kind === k.slug ? "true" : undefined}
              className={`chip ${kind === k.slug ? "!bg-navy !text-paper" : ""}`}
            >
              {k.label.toUpperCase()} ({k.allowlisted})
            </Link>
          ))}
        </nav>

        {shown.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; nobody here yet.</p>
        ) : (
          <>
            <ul className="divide-y-2 divide-ink/10">
              {paged.items.map((e) => {
                const expired = Boolean(e.expiresAt && e.expiresAt <= now);
                return (
                  <li key={e.email} className="py-2.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <span className="min-w-0 flex-1 break-all font-semibold">{e.email}</span>
                      <span className="flex flex-wrap gap-1.5 font-pixel text-[7px] leading-relaxed">
                        <span className="bg-sky px-1.5 py-0.5">{label(e.kind).toUpperCase()}</span>
                        {expired ? (
                          <span className="bg-signal px-1.5 py-0.5 text-white">EXPIRED {fullDateFmt.format(e.expiresAt!).toUpperCase()}</span>
                        ) : e.expiresAt ? (
                          <span className="bg-amber px-1.5 py-0.5">UNTIL {fullDateFmt.format(e.expiresAt).toUpperCase()}</span>
                        ) : (
                          <span className="bg-panel px-1.5 py-0.5">NO END DATE</span>
                        )}
                        {e.joined ? (
                          <span className="bg-phosphor px-1.5 py-0.5">JOINED{e.joinedHandle ? ` · ${e.joinedHandle}` : ""}</span>
                        ) : (
                          <span className="bg-beige px-1.5 py-0.5">NOT SIGNED IN YET</span>
                        )}
                      </span>
                    </div>
                    {e.note && <p className="text-xs text-ink/75">{e.note}</p>}
                    <div className="mt-2 flex flex-wrap items-start gap-2">
                      <details className="min-w-0 flex-1">
                        <summary className="chip">EDIT</summary>
                        <AllowEditForm entry={{ email: e.email, kind: e.kind, note: e.note, expires: e.expiresAt ? dayKey(e.expiresAt) : "" }} kinds={choices} />
                      </details>
                      <form action={removeFromAllowlist}>
                        <input type="hidden" name="email" value={e.email} />
                        <ConfirmButton message={`Remove ${e.email}? ${e.joined ? "They're signed out and can't sign back in." : ""}`}>REMOVE</ConfirmButton>
                      </form>
                    </div>
                  </li>
                );
              })}
            </ul>
            <PaginationLinks
              page={paged.page}
              total={paged.total}
              pageSize={ALLOWLIST_PER_PAGE}
              hrefFor={pageHref}
              itemLabel="entries"
            />
          </>
        )}
      </Window>
    </div>
  );
}

/** Member types: rename the built-in ones, create your own (guest, other university, mentor…), delete unused ones. */
export async function Kinds() {
  const kinds = await memberKindsWithUsage();
  return (
    <div className="space-y-6">
      <Window title="NEW_TYPE.EXE">
        <p className="mb-3 text-sm">
          Types describe who someone is when they aren&apos;t a PSUT student: shown on their profile and used to filter the allowlist and members.
        </p>
        <KindForm />
      </Window>
      <Window title={`MEMBER_TYPES (${kinds.length})`}>
        <ul className="divide-y-2 divide-ink/10">
          {kinds.map((k) => (
            <li key={k.slug} className="py-3">
              <p className="mb-2 flex flex-wrap items-baseline gap-x-2">
                <span className="font-pixel text-[9px]">{k.label.toUpperCase()}</span>
                <code className="bg-beige/60 px-1 text-xs">{k.slug}</code>
                {k.builtIn && <span className="bg-panel px-1.5 py-0.5 font-pixel text-[7px]">BUILT-IN</span>}
                <span className="font-term text-base text-ink/75">
                  {k.members} member{k.members === 1 ? "" : "s"} · {k.allowlisted} allowlisted
                </span>
                {k.members > 0 && (
                  <Link href={`/admin?section=people&tab=members&kind=${k.slug}`} className="chip ml-auto">
                    SEE MEMBERS ▶
                  </Link>
                )}
              </p>
              <KindEditForm kind={k} />
            </li>
          ))}
        </ul>
      </Window>
    </div>
  );
}
