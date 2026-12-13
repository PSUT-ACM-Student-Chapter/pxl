import { alias } from "drizzle-orm/pg-core";
import { and, asc, count, desc, eq, inArray, like } from "drizzle-orm";
import Link from "next/link";
import { clubBadges, dailySolves, db, duels, minidivs, userBadges, users } from "@/db";
import { Window } from "@/components/Window";
import { getAnnouncement, getContestFilter, getGlobalHomeLayout, getSetupOrder } from "@/lib/admin";
import { atcoderUpcoming } from "@/lib/atcoder";
import { contestHideReason } from "@/lib/contest-filter";
import { length } from "@/lib/contest-reminders";
import { ensureDaily } from "@/lib/daily";
import { hiddenRoundIds, rawContestsState } from "@/lib/live";
import { dayKey } from "@/lib/scoring";
import { cancelDuelAsAdmin, cancelMinidivAsAdmin, deleteClubBadge, revokeClubBadge, setContestFilterOverrideAction } from "../actions";
import { AnnouncementForm, AwardForm, ClubBadgeForm, ConfirmButton, ContestFilterForm, HomeLayoutForm, RerollForm, SetupOrderForm } from "../forms";
import { dateTimeFmt } from "@/components/format";

/** Club badges for real chapter events: summary stats, award/create forms, and a 2-column badge card grid. */
export async function Badges() {
  const [clubs, awarded] = await Promise.all([
    db.select().from(clubBadges).orderBy(asc(clubBadges.createdAt)),
    db
      .select({ badgeId: userBadges.badgeId, userId: users.id, handle: users.cfHandle, email: users.email })
      .from(userBadges)
      .innerJoin(users, eq(users.id, userBadges.userId))
      .where(like(userBadges.badgeId, "club:%")),
  ]);
  const uniqueHolders = new Set(awarded.map((a) => a.userId)).size;

  return (
    <div className="space-y-6">
      <ul className="grid grid-cols-3 gap-3">
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">CLUB BADGES</span>
          <span className="mt-1 block font-pixel text-xl text-title">{clubs.length}</span>
          <span className="block font-term text-base text-ink/75">event &amp; chapter awards</span>
        </li>
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">TOTAL AWARDED</span>
          <span className="mt-1 block font-pixel text-xl text-title">{awarded.length}</span>
          <span className="block font-term text-base text-ink/75">badge grants</span>
        </li>
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">UNIQUE HOLDERS</span>
          <span className="mt-1 block font-pixel text-xl text-title">{uniqueHolders}</span>
          <span className="block font-term text-base text-ink/75">members recognized</span>
        </li>
      </ul>

      <div className={`grid gap-6 [&>*]:min-w-0 ${clubs.length > 0 ? "lg:grid-cols-2" : ""}`}>
        {clubs.length > 0 && (
          <Window title="AWARD_BADGE.EXE">
            <AwardForm badges={clubs} />
          </Window>
        )}
        <Window title="NEW_BADGE.EXE">
          <ClubBadgeForm />
        </Window>
      </div>

      <Window title={`BADGE_CATALOG (${clubs.length})`}>
        {clubs.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no club badges yet. create the first one above.</p>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {clubs.map((c) => {
              const holders = awarded.filter((a) => a.badgeId === `club:${c.slug}`);
              return (
                <li key={c.slug} className="flex flex-col gap-3 border-2 border-line bg-surface p-3">
                  <div className="flex items-start gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center border-2 border-line bg-grape font-pixel text-xs text-white" aria-hidden>
                      {c.icon}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-pixel text-[9px] text-title">{c.name}</span>
                        <span className="bg-panel px-1.5 py-0.5 font-term text-sm text-ink/80">
                          {holders.length} holder{holders.length === 1 ? "" : "s"}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-ink/75">{c.description}</p>
                    </div>
                    <form action={deleteClubBadge}>
                      <input type="hidden" name="slug" value={c.slug} />
                      <ConfirmButton message={`Delete "${c.name}" for everyone who has it?`} className="chip chip-danger !px-2 !py-1 !text-xs">
                        ✕
                      </ConfirmButton>
                    </form>
                  </div>

                  <div className="flex flex-wrap gap-1.5 border-t-2 border-ink/10 pt-2">
                    {holders.length === 0 ? (
                      <span className="font-term text-base text-ink/60">&gt; not awarded yet</span>
                    ) : (
                      holders.map((h) => (
                        <form key={h.userId} action={revokeClubBadge} className="inline-flex items-center gap-1 border-2 border-line bg-panel pl-2 text-xs">
                          <input type="hidden" name="slug" value={c.slug} />
                          <input type="hidden" name="userId" value={h.userId} />
                          {h.handle ?? h.email}
                          <ConfirmButton
                            title="REVOKE CLUB BADGE"
                            message={`Revoke the "${c.name}" badge from ${h.handle ?? h.email}?`}
                            confirmLabel="REVOKE BADGE"
                            buttonTitle={`Revoke from ${h.handle ?? h.email}`}
                            className="border-l-2 border-line px-1.5 py-0.5 text-signal hover:bg-signal hover:text-white"
                          >
                            ✕
                          </ConfirmButton>
                        </form>
                      ))
                    )}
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

/** The committee's global default order and visibility for home-page blocks and /me setup sections. */
export async function HomeLayout() {
  const [current, setupOrder] = await Promise.all([getGlobalHomeLayout(), getSetupOrder()]);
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

      <Window title="SETUP_ORDER.CFG">
        <p className="mb-4 text-sm">
          Drag sections (or use ▲ ▼) to control the order members see on{" "}
          <Link href="/me" className="underline">
            /me
          </Link>{" "}
          (account setup &amp; settings). Only admins can change this order.
        </p>
        <SetupOrderForm current={setupOrder} />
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

/** Configure which Codeforces & AtCoder contests are hidden across /contests, /live, calendar, duels and Discord. */
export async function Contests() {
  const [filter, cfRaw, atcoderRaw, manualHidden] = await Promise.all([
    getContestFilter(),
    rawContestsState({ backgroundRefresh: true }).catch(() => null),
    atcoderUpcoming({ backgroundRefresh: true, includeHidden: true }).catch(() => []),
    hiddenRoundIds().catch(() => new Set<number>()),
  ]);

  const all = [
    ...[...(cfRaw?.live ?? []), ...(cfRaw?.upcoming ?? [])].map((c) => {
      const key = `cf:${c.id}`;
      const manual = manualHidden.has(c.id);
      return {
        key,
        site: "Codeforces",
        name: c.name,
        durationSec: c.durationSec,
        url: `https://codeforces.com/contests/${c.id}`,
        reason: manual ? "manually hidden" : contestHideReason({ key, name: c.name, durationSec: c.durationSec }, filter),
      };
    }),
    ...atcoderRaw.map((c) => {
      const key = `ac:${c.id}`;
      return {
        key,
        site: "AtCoder",
        name: c.name,
        durationSec: c.durationSec,
        url: `https://atcoder.jp/contests/${c.id}`,
        reason: contestHideReason({ key, name: c.name, durationSec: c.durationSec }, filter),
      };
    }),
  ];

  const hidden = all.filter((c): c is typeof c & { reason: string } => c.reason !== null);
  const byKey = new Map(all.map((c) => [c.key, c]));
  const overridden = filter.allowedIds
    .filter((key) => !(key.startsWith("cf:") && manualHidden.has(Number(key.slice(3)))))
    .map((key) => {
      const found = byKey.get(key);
      if (found) return found;
      const isCf = key.startsWith("cf:");
      const id = key.slice(3);
      return {
        key,
        site: isCf ? "Codeforces" : "AtCoder",
        name: `${isCf ? "Codeforces" : "AtCoder"} #${id}`,
        durationSec: null as number | null,
        url: isCf ? `https://codeforces.com/contests/${id}` : `https://atcoder.jp/contests/${id}`,
      };
    });

  return (
    <div className="space-y-6">
      <Window title="CONTEST_FILTER.CFG">
        <p className="mb-4 text-sm">
          Hide noisy or unrated contests from{" "}
          <Link href="/contests" className="underline">
            /contests
          </Link>
          ,{" "}
          <Link href="/live" className="underline">
            /live
          </Link>
          , the calendar feed, duels, and Discord reminders. Changes take effect immediately.
        </p>
        <ContestFilterForm key={`${filter.maxDurationHours ?? ""}|${filter.ignorePatterns.join("\n")}`} current={filter} />
      </Window>

      <Window title={`CURRENTLY_HIDDEN (${hidden.length})`}>
        {hidden.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no live or upcoming contests are hidden by the current rules.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/10 text-sm">
            {hidden.map((c) => (
              <li key={c.key} className="flex flex-wrap items-center gap-3 py-2.5">
                <span className="border-2 border-line bg-surface px-1.5 font-pixel text-[7px] leading-relaxed">{c.site.toUpperCase()}</span>
                <div className="min-w-0 flex-1">
                  <a href={c.url} target="_blank" rel="noreferrer" className="font-semibold hover:underline">
                    {c.name}
                  </a>
                  <div className="text-xs text-ink/75">
                    {length(c.durationSec)} · hidden: {c.reason}
                  </div>
                </div>
                <form action={setContestFilterOverrideAction}>
                  <input type="hidden" name="key" value={c.key} />
                  <input type="hidden" name="name" value={c.name} />
                  <input type="hidden" name="allow" value="1" />
                  <button className="chip">SHOW ANYWAY</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Window>

      {overridden.length > 0 && (
        <Window title={`OVERRIDDEN_CONTESTS (${overridden.length})`}>
          <p className="mb-3 text-sm">Contests explicitly allowed despite matching the duration or title rules.</p>
          <ul className="divide-y-2 divide-ink/10 text-sm">
            {overridden.map((c) => (
              <li key={c.key} className="flex flex-wrap items-center gap-3 py-2.5">
                <span className="border-2 border-line bg-phosphor px-1.5 font-pixel text-[7px] leading-relaxed">{c.site.toUpperCase()}</span>
                <div className="min-w-0 flex-1">
                  <a href={c.url} target="_blank" rel="noreferrer" className="font-semibold hover:underline">
                    {c.name}
                  </a>
                  {c.durationSec != null && <div className="text-xs text-ink/75">{length(c.durationSec)} · shown by override</div>}
                </div>
                <form action={setContestFilterOverrideAction}>
                  <input type="hidden" name="key" value={c.key} />
                  <input type="hidden" name="name" value={c.name} />
                  <input type="hidden" name="allow" value="0" />
                  <button className="chip chip-danger">REMOVE OVERRIDE</button>
                </form>
              </li>
            ))}
          </ul>
        </Window>
      )}
    </div>
  );
}
