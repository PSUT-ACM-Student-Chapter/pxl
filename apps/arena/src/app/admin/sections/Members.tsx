import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { Handle } from "@/components/Handle";
import { Window } from "@/components/Window";
import { MEMBER_STATUSES, type MemberStatus, memberKindsWithUsage, searchMembers } from "@/lib/admin";
import { setMemberBatch, setMemberKind, updateMember } from "../actions";
import { ConfirmButton, DeleteMemberForm } from "../forms";
import { fullDateFmt } from "@/components/format";

const STATUS_LABEL: Record<MemberStatus, string> = { all: "everyone", visible: "visible", hidden: "hidden", banned: "banned", admins: "admins", unlinked: "no handle yet" };

type Me = { id: string };

/** Search, filter and manage members. Filters live in the URL so a search can be shared or reloaded. */
export async function Members({ me, q, kind, status, page }: { me: Me; q: string; kind: string; status: MemberStatus; page: number }) {
  const kinds = await memberKindsWithUsage();
  const validKind = kinds.some((k) => k.slug === kind) ? kind : "";
  const { rows, total, pages } = await searchMembers({ q, kind: validKind, status, page });
  const qs = (patch: Record<string, string | number>) => {
    const p = new URLSearchParams({ section: "members" });
    const next = { q, kind: validKind, status, page, ...patch };
    for (const [k, v] of Object.entries(next)) if (v && !(k === "status" && v === "all") && !(k === "page" && v === 1)) p.set(k, String(v));
    return `/admin?${p}`;
  };

  return (
    <div className="space-y-6">
      <Window title="FIND_MEMBERS">
        <form method="get" action="/admin" className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
          <input type="hidden" name="section" value="members" />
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
          <button className="btn">⌕ SEARCH</button>
        </form>
        <div className="mt-3 flex flex-wrap items-center gap-3 font-term text-lg">
          <span>
            &gt; {total} member{total === 1 ? "" : "s"}
            {q || validKind || status !== "all" ? " match" : ""}
          </span>
          {(q || validKind || status !== "all") && (
            <Link href="/admin?section=members" className="chip">
              CLEAR FILTERS
            </Link>
          )}
          <a href={`/admin/export?${new URLSearchParams({ q, kind: validKind, status })}`} className="chip ml-auto">
            ⇩ EXPORT CSV
          </a>
        </div>
      </Window>

      {rows.length === 0 ? (
        <p className="font-term text-xl text-ink/70">&gt; nobody matches.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((m) => (
            <li key={m.id} className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
              <div className="flex flex-wrap items-start gap-3">
                {m.cfHandle ? <Avatar seed={m.cfHandle} size={36} /> : <span className="grid h-9 w-9 place-items-center border-2 border-dashed border-ink/40 font-pixel text-[8px]">?</span>}
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    {m.cfHandle ? <Handle handle={m.cfHandle} rating={m.cfRating} /> : <span className="font-semibold text-ink/70">no handle yet</span>}
                    <span>{m.name}</span>
                    {m.cfRating != null && <span className="font-term text-base text-ink/70">rating {m.cfRating}</span>}
                  </p>
                  <p className="break-all text-xs text-ink/75">{m.email}</p>
                  <p className="mt-1 flex flex-wrap gap-1.5 font-pixel text-[7px] leading-relaxed">
                    {m.isAdmin && <span className="bg-console px-1.5 py-0.5 text-paper">ADMIN</span>}
                    {m.isCommittee && <span className="bg-grape px-1.5 py-0.5 text-white">COMMITTEE</span>}
                    {m.isDeveloper && <span className="bg-crt px-1.5 py-0.5 text-phosphor">DEVELOPER</span>}
                    {m.banned && <span className="bg-signal px-1.5 py-0.5 text-white">BANNED</span>}
                    {m.hidden && <span className="bg-beige px-1.5 py-0.5">HIDDEN</span>}
                    {m.id === me.id && <span className="bg-phosphor px-1.5 py-0.5">YOU</span>}
                    <span className="bg-sky px-1.5 py-0.5">JOINED {fullDateFmt.format(m.createdAt).toUpperCase()}</span>
                    {m.cfSyncedAt && <span className="bg-panel px-1.5 py-0.5">SYNCED {fullDateFmt.format(m.cfSyncedAt).toUpperCase()}</span>}
                  </p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3 border-t-2 border-ink/10 pt-3">
                <form action={setMemberKind} className="flex items-end gap-2">
                  <input type="hidden" name="id" value={m.id} />
                  <div>
                    <label htmlFor={`kind-${m.id}`} className="label block">
                      Type
                    </label>
                    <select id={`kind-${m.id}`} name="kind" defaultValue={m.kind} className="field mt-1 w-auto !py-1.5">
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
                  <div>
                    <label htmlFor={`batch-${m.id}`} className="label block">
                      Batch
                    </label>
                    <input id={`batch-${m.id}`} name="batch" type="number" min={2000} max={new Date().getFullYear()} defaultValue={m.batch ?? ""} className="field mt-1 w-24 !py-1.5" />
                  </div>
                  <button className="chip">SET</button>
                </form>

                <div className="flex flex-wrap gap-2">
                  <MemberAction id={m.id} action={m.hidden ? "unhide" : "hide"} label={m.hidden ? "UNHIDE" : "HIDE"} />
                  {m.cfHandle && <MemberAction id={m.id} action="resync" label="↻ RE-SYNC" />}
                  {m.id !== me.id && <MemberAction id={m.id} action="sign-out" label="SIGN OUT EVERYWHERE" confirm={`Sign ${m.cfHandle ?? m.email} out on every device?`} />}
                  {m.isAdmin
                    ? m.id !== me.id && <MemberAction id={m.id} action="remove-admin" label="−ADMIN" confirm={`Remove admin rights from ${m.cfHandle ?? m.email}?`} danger />
                    : <MemberAction id={m.id} action="make-admin" label="+ADMIN" confirm={`Make ${m.cfHandle ?? m.email} an admin? They'll be able to do everything you can.`} />}
                  {m.isCommittee
                    ? <MemberAction id={m.id} action="remove-committee" label="−COMMITTEE" confirm={`Remove committee form-builder access from ${m.cfHandle ?? m.email}?`} danger />
                    : <MemberAction id={m.id} action="make-committee" label="+COMMITTEE" confirm={`Make ${m.cfHandle ?? m.email} a committee member? They'll be able to create and manage event forms.`} />}
                  {m.isDeveloper
                    ? <MemberAction id={m.id} action="remove-developer" label="−DEV" confirm={`Remove developer access from ${m.cfHandle ?? m.email}?`} danger />
                    : <MemberAction id={m.id} action="make-developer" label="+DEV" confirm={`Make ${m.cfHandle ?? m.email} a developer? They'll get the admin panel's sync, IDE, activity log and feedback, nothing else.`} />}
                  {m.banned
                    ? <MemberAction id={m.id} action="unban" label="UNBAN" />
                    : m.id !== me.id && <MemberAction id={m.id} action="ban" label="BAN" confirm={`Ban ${m.cfHandle ?? m.email}? They're signed out and can't sign back in.`} danger />}
                  {m.cfHandle && <MemberAction id={m.id} action="unlink" label="UNLINK HANDLE" confirm={`Unlink ${m.cfHandle}? Their solves and rating history are removed until they link again.`} danger />}
                </div>
              </div>

              {m.id !== me.id && (
                <details className="mt-3">
                  <summary className="chip chip-danger">DELETE ACCOUNT…</summary>
                  <div className="mt-2">
                    <DeleteMemberForm id={m.id} email={m.email} />
                  </div>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}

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

function MemberAction({ id, action, label, confirm, danger = false }: { id: string; action: string; label: string; confirm?: string; danger?: boolean }) {
  return (
    <form action={updateMember}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      {confirm ? (
        <ConfirmButton message={confirm} className={`chip ${danger ? "chip-danger" : ""}`}>
          {label}
        </ConfirmButton>
      ) : (
        <button className={`chip ${danger ? "chip-danger" : ""}`}>{label}</button>
      )}
    </form>
  );
}
