import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { fullDateFmt } from "@/components/format";
import { Handle } from "@/components/Handle";
import { UndoForm } from "@/components/UndoToast";
import { Window } from "@/components/Window";
import { MEMBER_STATUSES, type MemberStatus, memberKindsWithUsage, memberStatusCounts, searchMembers } from "@/lib/admin";
import { pct } from "@/lib/analytics-math";
import { serverNow } from "@/lib/clock";
import { bootstrapAdminEmails, getPolicySnapshot, rolesForUsers } from "@/lib/policy";
import { setMemberBatch, setMemberKind, setMemberSkillProfile, updateMember } from "../actions";
import { ConfirmButton, DeleteMemberForm } from "../forms";
import { updateMemberRolesAction } from "../policy-actions";

const STATUS_LABEL: Record<MemberStatus, string> = { all: "Everyone", visible: "Visible", hidden: "Hidden", banned: "Banned", admins: "Admins", unlinked: "No handle yet" };

type Me = { id: string; cfHandle: string | null; email: string };

/** Searchable member directory with summary quick-filters and collapsible per-member management drawers. */
export async function Members({
  me,
  canEditRoles = true,
  canExport = false,
  isSuper = false,
  q,
  kind,
  status,
  page,
}: {
  me: Me;
  canEditRoles?: boolean;
  canExport?: boolean;
  isSuper?: boolean;
  q: string;
  kind: string;
  status: MemberStatus;
  page: number;
}) {
  const [kinds, stats, now, snapshot] = await Promise.all([memberKindsWithUsage(), memberStatusCounts(), serverNow(), getPolicySnapshot()]);
  const validKind = kinds.some((k) => k.slug === kind) ? kind : "";
  const { rows, total, pages } = await searchMembers({ q, kind: validKind, status, page });
  const assignedMap = await rolesForUsers(rows.map((r) => r.id));
  const roleBySlug = new Map(snapshot.roles.map((r) => [r.slug, r]));
  const maxYear = new Date(now).getFullYear();
  const kindLabel = (slug: string) => kinds.find((k) => k.slug === slug)?.label ?? slug;
  const qs = (patch: Record<string, string | number>) => {
    const p = new URLSearchParams({ section: "people", tab: "members" });
    const next = { q, kind: validKind, status, page, ...patch };
    for (const [k, v] of Object.entries(next)) if (v && !(k === "status" && v === "all") && !(k === "page" && v === 1)) p.set(k, String(v));
    return `/admin?${p}`;
  };

  const quickFilters: { label: string; value: number; hint: string; target: MemberStatus }[] = [
    { label: "ALL MEMBERS", value: stats.members, hint: `${stats.verified} verified (${pct(stats.verified, stats.members)}%)`, target: "all" },
    { label: "UNLINKED", value: stats.unlinked, hint: "no CF handle yet", target: "unlinked" },
    { label: "ADMINS", value: stats.admins, hint: "full panel access", target: "admins" },
    { label: "HIDDEN", value: stats.hidden, hint: "off public boards", target: "hidden" },
    { label: "BANNED", value: stats.banned, hint: "blocked sign-in", target: "banned" },
  ];

  return (
    <div className="space-y-6">
      {/* Quick-filter summary strip */}
      <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        {quickFilters.map((f) => {
          const active = status === f.target && !q && !validKind;
          return (
            <li key={f.label}>
              <Link
                href={qs({ status: f.target, q: "", kind: "", page: 1 })}
                className={`block h-full border-[3px] border-line p-2.5 shadow-[3px_3px_0_0_var(--color-shadow)] ${
                  active ? "bg-navy text-paper" : "bg-surface hover:bg-panel"
                }`}
              >
                <span className={`block font-pixel text-[7px] tracking-widest ${active ? "text-glow" : "text-ink/70"}`}>{f.label}</span>
                <span className={`mt-1 block font-pixel text-lg ${active ? "text-paper" : "text-title"}`}>{f.value}</span>
                <span className={`block font-term text-sm leading-tight ${active ? "text-paper/85" : "text-ink/75"}`}>{f.hint}</span>
              </Link>
            </li>
          );
        })}
      </ul>

      <Window title="DIRECTORY">
        <form method="get" action="/admin" className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
          <input type="hidden" name="section" value="people" />
          <input type="hidden" name="tab" value="members" />
          <div>
            <label htmlFor="m-q" className="label block">
              Search
            </label>
            <input id="m-q" name="q" type="search" defaultValue={q} placeholder="handle, name or email" className="field mt-1" />
          </div>
          <div>
            <label htmlFor="m-kind" className="label block">
              Type
            </label>
            <select id="m-kind" name="kind" defaultValue={validKind} className="field mt-1">
              <option value="">every type</option>
              {kinds.map((k) => (
                <option key={k.slug} value={k.slug}>
                  {k.label} ({k.members})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="m-status" className="label block">
              Status
            </label>
            <select id="m-status" name="status" defaultValue={status} className="field mt-1">
              {MEMBER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </div>
          <button className="btn">⌕ FILTER</button>
        </form>

        <div className="mt-3 flex flex-wrap items-center gap-3 border-b-2 border-ink/15 pb-3 font-term text-lg">
          <span>
            &gt; showing <strong>{rows.length}</strong> of <strong>{total}</strong> member{total === 1 ? "" : "s"}
          </span>
          {(q || validKind || status !== "all") && (
            <Link href="/admin?section=people&tab=members" className="chip">
              CLEAR FILTERS
            </Link>
          )}
          {canExport && (
            <a href={`/admin/export?${new URLSearchParams({ q, kind: validKind, status })}`} className="chip ml-auto">
              ⇩ EXPORT CSV
            </a>
          )}
        </div>

        {rows.length === 0 ? (
          <p className="py-6 font-term text-xl text-ink/70">&gt; nobody matches these filters.</p>
        ) : (
          <ul className="mt-3 space-y-3 md:mt-0 md:space-y-0 md:divide-y-2 md:divide-ink/15">
            {rows.map((m) => {
              const memberRoleSlugs = new Set(assignedMap.get(m.id) ?? []);
              if (m.isAdmin) memberRoleSlugs.add("admin");
              if (m.isCommittee) memberRoleSlugs.add("committee");
              if (m.isDeveloper) memberRoleSlugs.add("developer");
              const memberRoles = [...memberRoleSlugs]
                .map((s) => roleBySlug.get(s))
                .filter((r): r is NonNullable<typeof r> => Boolean(r))
                .sort((a, b) => b.priority - a.priority);
              const targetIsSuper =
                m.isAdmin ||
                bootstrapAdminEmails().includes(m.email.trim().toLowerCase()) ||
                memberRoles.some((r) => r.isSuper || r.capabilities.includes("*"));

              return (
                <li
                  key={m.id}
                  className="rounded-[2px] border-2 border-line-soft bg-surface p-3 shadow-[2px_2px_0_0_var(--color-shadow)] md:rounded-none md:border-0 md:bg-transparent md:px-0 md:py-3 md:shadow-none"
                >
                  <div className="grid items-center gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
                    {/* Identity */}
                    <div className="flex min-w-0 items-center gap-3">
                      {m.cfHandle ? (
                        <Avatar seed={m.cfHandle} size={34} />
                      ) : (
                        <span className="grid h-8.5 w-8.5 shrink-0 place-items-center border-2 border-dashed border-ink/40 font-pixel text-[8px]">?</span>
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          {m.cfHandle ? <Handle handle={m.cfHandle} rating={m.cfRating} /> : <span className="font-semibold text-ink/65">unlinked</span>}
                          <span className="truncate text-sm font-medium text-title md:text-ink">{m.name}</span>
                          {m.id === me.id && <span className="bg-phosphor px-1 font-pixel text-[7px] text-console">YOU</span>}
                        </div>
                        <p className="truncate text-xs text-ink/70">{m.email}</p>
                      </div>
                    </div>

                    {/* Metadata: structured key/value grid on mobile cards, inline flow on desktop */}
                    <div className="grid grid-cols-2 gap-2 border-t border-line-soft pt-2 text-xs md:flex md:flex-wrap md:items-center md:gap-x-3 md:gap-y-1 md:border-0 md:pt-0">
                      <div className="md:contents">
                        <span className="block font-mono text-[10px] uppercase text-ink/70 md:hidden">Type &amp; Batch</span>
                        <span className="inline-block border border-line/50 bg-panel px-1.5 py-0.5 font-semibold">
                          {kindLabel(m.kind)}
                          {m.batch ? ` · ${m.batch}` : ""}
                        </span>
                      </div>
                      <div className="md:contents">
                        <span className="block font-mono text-[10px] uppercase text-ink/70 md:hidden">Codeforces</span>
                        <span className="font-term text-base text-ink/80">
                          {m.cfRating != null ? `CF ${m.cfRating}` : "unrated"}
                        </span>
                      </div>
                      {(m.skillTier || (m.cohortTags && m.cohortTags.length > 0) || m.discordId) && (
                        <div className="col-span-2 flex flex-wrap items-center gap-1.5 md:contents">
                          {m.skillTier && (
                            <span
                              className={`px-1.5 py-0.5 font-pixel text-[7px] uppercase ${
                                m.skillTier === "easy"
                                  ? "bg-phosphor/30 text-ink"
                                  : m.skillTier === "hard"
                                    ? "bg-signal/25 text-ink"
                                    : "bg-amber/40 text-ink"
                              }`}
                            >
                              {m.skillTier}
                            </span>
                          )}
                          {m.cohortTags?.slice(0, 2).map((tag) => (
                            <span key={tag} className="bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-ink/80">
                              {tag}
                            </span>
                          ))}
                          {m.cohortTags && m.cohortTags.length > 2 && (
                            <span
                              title={m.cohortTags.slice(2).join(", ")}
                              className="bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-ink/70"
                            >
                              +{m.cohortTags.length - 2}
                            </span>
                          )}
                          {m.discordId && <span className="bg-acm/15 px-1.5 py-0.5 font-pixel text-[7px] text-acm-dark">DC ✓</span>}
                        </div>
                      )}
                      <span className="col-span-2 font-term text-sm text-ink/65 md:col-span-1">
                        {m.lastSolvedAt ? `active ${fullDateFmt.format(m.lastSolvedAt)}` : `joined ${fullDateFmt.format(m.createdAt)}`}
                      </span>
                    </div>

                    {/* Roles + status tags */}
                    {(memberRoles.length > 0 || m.banned || m.hidden) && (
                      <div className="flex flex-wrap items-center gap-1.5 md:justify-end">
                        {memberRoles.map((r) => (
                          <span key={r.slug} className={`px-1.5 py-0.5 font-pixel text-[7px] ${r.color}`}>
                            {r.name.toUpperCase()}
                          </span>
                        ))}
                        {m.banned && <span className="bg-signal px-1.5 py-0.5 font-pixel text-[7px] text-white">BANNED</span>}
                        {m.hidden && <span className="bg-beige px-1.5 py-0.5 font-pixel text-[7px] text-console">HIDDEN</span>}
                      </div>
                    )}
                  </div>

                  {/* Collapsible management drawer */}
                  <details className="group mt-2.5 border-t border-line-soft pt-2 md:mt-2 md:border-0 md:pt-0">
                    <summary className="chip inline-flex cursor-pointer list-none items-center text-xs pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
                      <span className="group-open:hidden">MANAGE ▾</span>
                      <span className="hidden group-open:inline">CLOSE ▴</span>
                    </summary>
                    <div className="mt-2.5 grid gap-4 border-2 border-line bg-panel p-3 lg:grid-cols-3">
                      {/* Column 1: Profile */}
                      <div className="space-y-2.5">
                        <p className="font-pixel text-[7px] tracking-widest text-ink/70">PROFILE</p>
                        <form action={setMemberKind} className="flex items-end gap-2">
                          <input type="hidden" name="id" value={m.id} />
                          <div className="min-w-0 flex-1">
                            <label htmlFor={`kind-${m.id}`} className="label block">
                              Type
                            </label>
                            <select id={`kind-${m.id}`} name="kind" defaultValue={m.kind} className="field mt-1 !py-1.5">
                              {kinds.map((k) => (
                                <option key={k.slug} value={k.slug}>
                                  {k.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <button className="chip">SET</button>
                        </form>
                        <form action={setMemberBatch} className="flex items-end gap-2">
                          <input type="hidden" name="id" value={m.id} />
                          <div className="min-w-0 flex-1">
                            <label htmlFor={`batch-${m.id}`} className="label block">
                              Batch
                            </label>
                            <input id={`batch-${m.id}`} name="batch" type="number" min={2000} max={maxYear} defaultValue={m.batch ?? ""} className="field mt-1 !py-1.5" />
                          </div>
                          <button className="chip">SET</button>
                        </form>
                        <form
                          key={`${m.id}:${m.skillTier ?? "auto"}:${(m.cohortTags ?? []).join(",")}`}
                          action={setMemberSkillProfile}
                          className="space-y-2 border-t border-line-soft pt-2"
                        >
                          <input type="hidden" name="id" value={m.id} />
                          <div>
                            <label htmlFor={`tier-${m.id}`} className="label block">
                              Skill tier
                            </label>
                            <select
                              id={`tier-${m.id}`}
                              name="skillTier"
                              defaultValue={m.skillTier ?? ""}
                              className="field mt-1 !py-1.5"
                            >
                              <option value="">Auto (by rating)</option>
                              <option value="easy">Easy</option>
                              <option value="medium">Medium</option>
                              <option value="hard">Hard</option>
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`cohorts-${m.id}`} className="label block">
                              Cohort tags <span className="font-normal text-ink/60">(comma-separated, up to 6)</span>
                            </label>
                            <input
                              id={`cohorts-${m.id}`}
                              name="cohortTags"
                              defaultValue={(m.cohortTags ?? []).join(", ")}
                              placeholder="Freshman, Track A, ICPC Squad"
                              className="field mt-1 !py-1.5 text-xs"
                            />
                          </div>
                          <button className="chip">SAVE SKILL PROFILE</button>
                        </form>
                        <p className="font-term text-sm text-ink/70">
                          joined {fullDateFmt.format(m.createdAt)}
                          {m.cfSyncedAt ? ` · synced ${fullDateFmt.format(m.cfSyncedAt)}` : ""}
                        </p>
                      </div>

                      {/* Column 2: Roles */}
                      <div className="space-y-2.5">
                        <p className="font-pixel text-[7px] tracking-widest text-ink/70">ROLES &amp; PERMISSIONS</p>
                        {canEditRoles && (isSuper || !targetIsSuper) ? (
                          <form action={updateMemberRolesAction} className="space-y-2">
                            <input type="hidden" name="userId" value={m.id} />
                            <div className="flex flex-wrap gap-1.5">
                              {snapshot.roles.map((r) => {
                                const checked = memberRoleSlugs.has(r.slug);
                                const roleIsSuper = r.isSuper || r.capabilities.includes("*");
                                const lockedSelfAdmin = m.id === me.id && roleIsSuper && checked;
                                const lockedNonSuper = !isSuper && roleIsSuper;
                                const disabled = lockedSelfAdmin || lockedNonSuper;
                                return (
                                  <label
                                    key={r.slug}
                                    className={`inline-flex items-center gap-1.5 border-2 border-line px-2 py-0.5 text-xs ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"} ${checked ? r.color : "bg-surface text-ink"}`}
                                  >
                                    <input
                                      type="checkbox"
                                      name="roles"
                                      value={r.slug}
                                      defaultChecked={checked}
                                      disabled={disabled}
                                      className="accent-acm"
                                    />
                                    {lockedSelfAdmin && <input type="hidden" name="roles" value={r.slug} />}
                                    {r.name}
                                  </label>
                                );
                              })}
                            </div>
                            <button className="chip">SAVE ROLES</button>
                          </form>
                        ) : (
                          <p className="font-term text-base text-ink/70">
                            {canEditRoles ? "> only super-admins can change a super-admin's roles" : "> role editing requires admin.members.roles"}
                          </p>
                        )}
                      </div>

                      {/* Column 3: Account & Safety */}
                      <div className="space-y-2.5">
                        <p className="font-pixel text-[7px] tracking-widest text-ink/70">ACCOUNT &amp; SAFETY</p>
                        <div className="flex flex-wrap gap-2">
                          <MemberAction id={m.id} action={m.hidden ? "unhide" : "hide"} label={m.hidden ? "UNHIDE" : "HIDE"} />
                          {m.cfHandle && <MemberAction id={m.id} action="resync" label="↻ RE-SYNC" />}
                          {(isSuper || !targetIsSuper) && m.id !== me.id && (
                            <MemberAction id={m.id} action="sign-out" label="SIGN OUT" confirm={`Sign ${m.cfHandle ?? m.email} out on every device?`} />
                          )}
                          {m.banned
                            ? <MemberAction id={m.id} action="unban" label="UNBAN" />
                            : (isSuper || !targetIsSuper) && m.id !== me.id && <MemberAction id={m.id} action="ban" label="BAN" confirm={`Ban ${m.cfHandle ?? m.email}? They're signed out and can't sign back in.`} danger />}
                          {(isSuper || !targetIsSuper) && m.cfHandle && (
                            <MemberAction id={m.id} action="unlink" label="UNLINK HANDLE" confirm={`Unlink ${m.cfHandle}? Their solves and rating history are removed until they link again.`} danger />
                          )}
                        </div>
                        {(isSuper || !targetIsSuper) && m.id !== me.id && (
                          <details className="pt-1">
                            <summary className="chip chip-danger cursor-pointer">DELETE ACCOUNT…</summary>
                            <div className="mt-2">
                              <DeleteMemberForm id={m.id} email={m.email} />
                            </div>
                          </details>
                        )}
                      </div>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </Window>

      {pages > 1 && (
        <nav aria-label="Member pages" className="flex flex-wrap items-center gap-3 font-term text-xl">
          {page > 1 && (
            <Link href={qs({ page: page - 1 })} className="chip">
              ◀ PREV
            </Link>
          )}
          <span>
            page {page}/{pages}
          </span>
          {page < pages && (
            <Link href={qs({ page: page + 1 })} className="chip">
              NEXT ▶
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}

const REVERSE_MEMBER_ACTION: Record<string, { reverse: string; message: string; label: string }> = {
  hide: { reverse: "unhide", message: "Member hidden from leaderboards.", label: "UNHIDE" },
  unhide: { reverse: "hide", message: "Member visible on leaderboards.", label: "HIDE" },
  ban: { reverse: "unban", message: "Member banned.", label: "UNBAN" },
  unban: { reverse: "ban", message: "Member unbanned.", label: "BAN" },
};

function MemberAction({ id, action, label, confirm, danger = false }: { id: string; action: string; label: string; confirm?: string; danger?: boolean }) {
  const rev = REVERSE_MEMBER_ACTION[action];
  const inner = (
    <>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      {confirm ? (
        <ConfirmButton message={confirm} className={`chip ${danger ? "chip-danger" : ""}`}>
          {label}
        </ConfirmButton>
      ) : (
        <button className={`chip ${danger ? "chip-danger" : ""}`}>{label}</button>
      )}
    </>
  );

  if (rev) {
    return (
      <UndoForm
        action={updateMember}
        undoAction={updateMember}
        undoFields={{ id, action: rev.reverse }}
        undoMessage={rev.message}
        undoLabel={rev.label}
      >
        {inner}
      </UndoForm>
    );
  }

  return <form action={updateMember}>{inner}</form>;
}
