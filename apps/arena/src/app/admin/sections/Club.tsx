import { alias } from "drizzle-orm/pg-core";
import { and, asc, count, desc, eq, inArray, like } from "drizzle-orm";
import Link from "next/link";
import { clubBadges, dailySolves, db, duels, minidivs, userBadges, users } from "@/db";
import { Window } from "@/components/Window";
import { getAnnouncement, getGlobalHomeLayout } from "@/lib/admin";
import { ensureDaily } from "@/lib/daily";
import { dayKey } from "@/lib/scoring";
import { cancelDuelAsAdmin, cancelMinidivAsAdmin, deleteClubBadge, revokeClubBadge } from "../actions";
import { AnnouncementForm, AwardForm, ClubBadgeForm, ConfirmButton, HomeLayoutForm, RerollForm } from "../forms";
import { dateTimeFmt } from "@/components/format";

/** Club badges for real chapter events: create, award, revoke, delete. */
export async function Badges() {
  const [clubs, awarded] = await Promise.all([
    db.select().from(clubBadges).orderBy(asc(clubBadges.createdAt)),
    db
      .select({ badgeId: userBadges.badgeId, userId: users.id, handle: users.cfHandle, email: users.email })
      .from(userBadges)
      .innerJoin(users, eq(users.id, userBadges.userId))
      .where(like(userBadges.badgeId, "club:%")),
  ]);
  return (
    <div className="space-y-6">
      {clubs.length > 0 && (
        <Window title="AWARD.EXE">
          <AwardForm badges={clubs} />
        </Window>
      )}
      <Window title={`CLUB_BADGES (${clubs.length})`}>
        <p className="mb-3 text-sm">Badges the committee hands out for real chapter events. Members see them on their profile and can pin them.</p>
        {clubs.length === 0 && <p className="font-term text-xl text-ink/70">&gt; no club badges yet. create the first one below.</p>}
        <ul className="divide-y-2 divide-ink/10 text-sm">
          {clubs.map((c) => {
            const holders = awarded.filter((a) => a.badgeId === `club:${c.slug}`);
            return (
              <li key={c.slug} className="flex flex-wrap items-start gap-3 py-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center border-2 border-line bg-grape font-pixel text-[10px] text-white" aria-hidden>
                  {c.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-pixel text-[9px]">{c.name}</div>
                  <div className="text-xs text-ink/75">{c.description}</div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {holders.length === 0 && <span className="text-xs text-ink/70">nobody yet</span>}
                    {holders.map((h) => (
                      <form key={h.userId} action={revokeClubBadge} className="inline-flex items-center gap-1 border-2 border-line bg-surface pl-1.5 text-xs">
                        <input type="hidden" name="slug" value={c.slug} />
                        <input type="hidden" name="userId" value={h.userId} />
                        {h.handle ?? h.email}
                        <button className="border-l-2 border-line px-1.5 py-0.5 text-signal hover:bg-signal hover:text-white" aria-label={`Revoke from ${h.handle ?? h.email}`} title="Revoke">
                          ✕
                        </button>
                      </form>
                    ))}
                  </div>
                </div>
                <form action={deleteClubBadge}>
                  <input type="hidden" name="slug" value={c.slug} />
                  <ConfirmButton message={`Delete "${c.name}" for everyone who has it?`}>DELETE BADGE</ConfirmButton>
                </form>
              </li>
            );
          })}
        </ul>
      </Window>
      <Window title="NEW_BADGE.EXE">
        <ClubBadgeForm />
      </Window>
    </div>
  );
}

const TONE: Record<string, string> = { info: "bg-sky", celebrate: "bg-phosphor", warning: "bg-amber" };

/** The banner at the top of every page. */
export async function Announce() {
  const a = await getAnnouncement();
  return (
    <div className="space-y-6">
      <Window title="ANNOUNCEMENT.TXT">
        {a ? (
          <div className="mb-4">
            <p className="label mb-1">Live now</p>
            <p className={`border-[3px] border-line px-3 py-2 font-term text-xl ${TONE[a.tone]}`}>📣 {a.text}</p>
          </div>
        ) : (
          <p className="mb-4 font-term text-xl text-ink/70">&gt; no announcement right now.</p>
        )}
        <AnnouncementForm current={a && { text: a.text, tone: a.tone, link: a.link ?? "", until: a.until ? dayKey(new Date(a.until)) : "" }} />
      </Window>
    </div>
  );
}

/** The committee's global default order and visibility for home-page blocks. */
export async function HomeLayout() {
  const current = await getGlobalHomeLayout();
  return (
    <div className="space-y-6">
      <Window title="HOME_LAYOUT.CFG">
        <p className="mb-4 text-sm">
          Drag blocks (or use ▲ ▼) and toggle <strong>VISIBLE / HIDDEN</strong> to control what appears on the main screen by default. Visitors and members who haven&apos;t customized their own layout see this configuration; members can still reorder or toggle blocks just for themselves. You can also arrange blocks directly on the{" "}
          <Link href="/" className="underline">
            home page
          </Link>{" "}
          and click <strong>SET AS GLOBAL DEFAULT</strong>.
        </p>
        <HomeLayoutForm current={current} />
      </Window>
    </div>
  );
}


/** Today's Daily Gud (replace a broken problem), open duels and Mini Divs (stop them). */
export async function Games() {
  const challenger = alias(users, "challenger");
  const opponent = alias(users, "opponent");
  const today = await ensureDaily();
  const [solvedCounts, openDuels, openDivs] = await Promise.all([
    db.select({ tier: dailySolves.tier, n: count() }).from(dailySolves).where(eq(dailySolves.day, today.day)).groupBy(dailySolves.tier),
    db
      .select({ id: duels.id, status: duels.status, createdAt: duels.createdAt, a: challenger.cfHandle, b: opponent.cfHandle, rating: duels.targetRating })
      .from(duels)
      .innerJoin(challenger, eq(challenger.id, duels.challengerId))
      .innerJoin(opponent, eq(opponent.id, duels.opponentId))
      .where(inArray(duels.status, ["pending", "active"]))
      .orderBy(desc(duels.createdAt)),
    db.select().from(minidivs).where(and(inArray(minidivs.status, ["lobby", "running"]))).orderBy(desc(minidivs.createdAt)),
  ]);

  return (
    <div className="space-y-6">
      <Window title={`DAILY_GUD · ${today.day}`}>
        <p className="mb-3 text-sm">If today&apos;s problem is broken, unfair or leaked, replace it with a fresh one. Its solves so far are removed.</p>
        <ul className="grid gap-3 sm:grid-cols-2">
          {today.problems.map((p) => (
            <li key={p.tier} className="border-2 border-line bg-surface p-3">
              <p className="font-pixel text-[9px]">{p.tier}</p>
              <p className="my-1 text-sm">
                {p.problemKey.replace("-", "")} · {p.problemName}
              </p>
              <p className="mb-2 font-term text-base text-ink/75">{solvedCounts.find((s) => s.tier === p.tier)?.n ?? 0} solved so far</p>
              <RerollForm tier={p.tier} problem={p.problemKey.replace("-", "")} />
            </li>
          ))}
        </ul>
      </Window>

      <Window title={`OPEN_DUELS (${openDuels.length})`}>
        {openDuels.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no duels pending or running.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {openDuels.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className={`border-2 border-line px-1.5 font-pixel text-[7px] leading-relaxed ${d.status === "active" ? "bg-signal text-white" : "bg-beige"}`}>
                  {d.status.toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  {d.a} vs {d.b} · {d.rating} · {dateTimeFmt.format(d.createdAt)}
                </span>
                <Link href={`/duels/${d.id}`} className="chip">
                  OPEN ▶
                </Link>
                <form action={cancelDuelAsAdmin}>
                  <input type="hidden" name="id" value={d.id} />
                  <ConfirmButton message={`Stop the duel ${d.a} vs ${d.b}? No result, no rating change.`}>STOP</ConfirmButton>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Window>

      <Window title={`OPEN_MINI_DIVS (${openDivs.length})`}>
        {openDivs.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no Mini Divs in the lobby or running.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {openDivs.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className={`border-2 border-line px-1.5 font-pixel text-[7px] leading-relaxed ${m.status === "running" ? "bg-signal text-white" : "bg-beige"}`}>
                  {m.status.toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  {m.title}
                  {m.startsAt ? ` · ${dateTimeFmt.format(m.startsAt)}` : ""}
                </span>
                <Link href={`/minidiv/${m.id}`} className="chip">
                  OPEN ▶
                </Link>
                <form action={cancelMinidivAsAdmin}>
                  <input type="hidden" name="id" value={m.id} />
                  <ConfirmButton message={`Stop "${m.title}"?`}>STOP</ConfirmButton>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Window>
    </div>
  );
}
