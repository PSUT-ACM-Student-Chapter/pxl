import { asc, desc, eq, like } from "drizzle-orm";
import { allowlist, clubBadges, db, userBadges, users } from "@/db";
import { Handle } from "@/components/Handle";
import { Window } from "@/components/Window";
import { requireAdmin } from "@/lib/auth";
import { lastSyncedLabel, seasonStart } from "@/lib/boards";
import { dayKey } from "@/lib/scoring";
import { deleteClubBadge, removeFromAllowlist, revokeClubBadge, updateMember } from "./actions";
import { AllowForm, AwardForm, ClubBadgeForm, SeasonForm, SyncForm } from "./forms";

export default async function AdminPage() {
  const me = await requireAdmin();
  const [members, allowed, season, synced, clubs, awarded] = await Promise.all([
    db.select().from(users).orderBy(desc(users.isAdmin), asc(users.cfHandleLower), asc(users.email)),
    db.select().from(allowlist).orderBy(asc(allowlist.email)),
    seasonStart(),
    lastSyncedLabel(),
    db.select().from(clubBadges).orderBy(asc(clubBadges.createdAt)),
    db
      .select({ badgeId: userBadges.badgeId, userId: users.id, handle: users.cfHandle, email: users.email })
      .from(userBadges)
      .innerJoin(users, eq(users.id, userBadges.userId))
      .where(like(userBadges.badgeId, "club:%")),
  ]);

  const btn = (id: string, action: string, label: string, danger = false) => (
    <form action={updateMember} className="inline">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      <button className={`underline ${danger ? "text-signal" : ""}`}>{label}</button>
    </form>
  );

  return (
    <div className="space-y-6">
      <h1 className="font-pixel text-lg text-navy">ADMIN PANEL</h1>

      <div className="grid gap-6 md:grid-cols-2">
        <Window title="SYNC.EXE">
          <p className="mb-3 font-term text-xl">&gt; {synced}</p>
          <SyncForm />
        </Window>
        <Window title="SEASON.CFG">
          <p className="mb-3 text-sm">&quot;Most improved&quot; counts rating gained since this date. Clear it to use the automatic semester start.</p>
          <SeasonForm current={dayKey(season)} />
        </Window>
      </div>

      <Window title="CLUB_BADGES">
        <p className="mb-3 text-sm">
          Badges the committee hands out for real chapter events. Members see them on their profile and can pin them.
        </p>
        {clubs.length > 0 && <AwardForm badges={clubs} />}
        <ul className="mt-4 divide-y-2 divide-ink/10 text-sm">
          {clubs.map((c) => {
            const holders = awarded.filter((a) => a.badgeId === `club:${c.slug}`);
            return (
              <li key={c.slug} className="flex flex-wrap items-start gap-3 py-2">
                <span className="grid h-8 w-8 shrink-0 place-items-center border-2 border-ink bg-grape font-pixel text-[10px] text-white" aria-hidden>
                  {c.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-pixel text-[9px]">{c.name}</div>
                  <div className="text-xs text-ink/60">{c.description}</div>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {holders.length === 0 && <span className="text-xs text-ink/50">nobody yet</span>}
                    {holders.map((h) => (
                      <form key={h.userId} action={revokeClubBadge} className="inline-flex items-center gap-1 border border-ink/30 bg-white px-1.5 text-xs">
                        <input type="hidden" name="slug" value={c.slug} />
                        <input type="hidden" name="userId" value={h.userId} />
                        {h.handle ?? h.email}
                        <button className="text-signal" aria-label={`Revoke from ${h.handle ?? h.email}`} title="Revoke">✕</button>
                      </form>
                    ))}
                  </div>
                </div>
                <details className="text-xs">
                  <summary className="cursor-pointer text-signal underline">delete…</summary>
                  <form action={deleteClubBadge} className="mt-1">
                    <input type="hidden" name="slug" value={c.slug} />
                    <button className="border-2 border-ink bg-signal px-2 py-0.5 text-white">delete for everyone</button>
                  </form>
                </details>
              </li>
            );
          })}
        </ul>
        <details className="mt-4">
          <summary className="cursor-pointer font-term text-lg text-acm-dark underline">+ new club badge</summary>
          <div className="mt-3">
            <ClubBadgeForm />
          </div>
        </details>
      </Window>

      <Window title="ALLOWLIST (non-@std emails)">
        <p className="mb-3 text-sm">Graduates and trainers whose university email no longer works can sign in with the email you add here.</p>
        <AllowForm />
        {allowed.length > 0 && (
          <ul className="mt-4 divide-y-2 divide-ink/10 text-sm">
            {allowed.map((a) => (
              <li key={a.email} className="flex items-center gap-3 py-1.5">
                <span className="flex-1 truncate">{a.email} · {a.kind}{a.note ? ` · ${a.note}` : ""}</span>
                <form action={removeFromAllowlist}>
                  <input type="hidden" name="email" value={a.email} />
                  <button className="text-signal underline">remove</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Window>

      <Window title={`MEMBERS (${members.length})`} bodyClassName="overflow-x-auto p-0">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-beige font-pixel text-[8px] uppercase">
            <tr>
              <th className="p-2">Handle</th>
              <th className="p-2">Name / email</th>
              <th className="p-2">Kind</th>
              <th className="p-2">Status</th>
              <th className="p-2">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y-2 divide-ink/10">
            {members.map((m) => (
              <tr key={m.id}>
                <td className="p-2">{m.cfHandle ? <Handle handle={m.cfHandle} rating={m.cfRating} /> : <span className="text-ink/50">—</span>}</td>
                <td className="p-2">{m.name}<div className="text-xs text-ink/60">{m.email}</div></td>
                <td className="p-2">{m.kind}{m.isAdmin ? " · admin" : ""}</td>
                <td className="p-2">{m.banned ? "banned" : m.hidden ? "hidden" : "visible"}</td>
                <td className="space-x-2 p-2">
                  {m.banned ? btn(m.id, "unban", "unban") : m.id !== me.id && btn(m.id, "ban", "ban", true)}
                  {m.hidden ? btn(m.id, "unhide", "unhide") : btn(m.id, "hide", "hide")}
                  {m.isAdmin ? m.id !== me.id && btn(m.id, "remove-admin", "-admin") : btn(m.id, "make-admin", "+admin")}
                  {m.cfHandle && btn(m.id, "unlink", "unlink", true)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Window>
    </div>
  );
}
