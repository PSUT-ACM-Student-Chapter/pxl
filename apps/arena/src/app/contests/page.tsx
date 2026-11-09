import { asc, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { db, minidivs } from "@/db";
import { CopyButton } from "@/components/CopyButton";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { atcoderUpcoming } from "@/lib/atcoder";
import { baseUrl } from "@/lib/base-url";
import { contestsState } from "@/lib/live";

export const metadata: Metadata = { title: "Contests · PXL Arena" };

const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Asia/Amman" });
const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Amman" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Amman" });

// One tab per kind of contest (?tab=), so each list is short and easy to scan.
const TABS = {
  codeforces: { label: "CODEFORCES", icon: "▲" },
  atcoder: { label: "ATCODER", icon: "◆" },
  minidivs: { label: "MINI DIVS", icon: "◷" },
} as const;
type Tab = keyof typeof TABS;

// AtCoder's own series colours: ABC blue, ARC orange, AGC red, AHC green.
const KIND: Record<string, string> = { ABC: "bg-acm text-white", ARC: "bg-amber", AGC: "bg-signal text-white", AHC: "bg-phosphor", other: "bg-beige" };

function length(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h >= 24 ? `${Math.round(h / 24)} days` : h ? `${h}h${m ? ` ${m}m` : ""}` : `${m} min`;
}

function until(ms: number) {
  const m = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return d ? `in ${d}d ${h}h` : h ? `in ${h}h ${m % 60}m` : `in ${m}m`;
}

/** The date block on the left of each row: weekday, day + month and the Amman time. */
function When({ at, live }: { at: Date | number; live: boolean }) {
  return (
    <div className={`w-20 shrink-0 border-2 border-line px-1 py-1 text-center leading-tight ${live ? "bg-signal text-white" : "bg-sky/50"}`}>
      <div className="font-pixel text-[8px]">{live ? "LIVE" : dayFmt.format(at).toUpperCase()}</div>
      <div className="text-sm font-semibold">{dateFmt.format(at)}</div>
      <div className="font-term text-lg">{timeFmt.format(at)}</div>
    </div>
  );
}

export default async function ContestsPage({ searchParams }: PageProps<"/contests">) {
  const sp = await searchParams;
  const tab: Tab = typeof sp.tab === "string" && sp.tab in TABS ? (sp.tab as Tab) : "codeforces";
  const [state, base, atcoder] = await Promise.all([contestsState(), baseUrl(), atcoderUpcoming()]);
  const divs = await db
    .select()
    .from(minidivs)
    .where(inArray(minidivs.status, ["lobby", "running"]))
    .orderBy(asc(minidivs.startsAt));
  const feed = `${base}/api/contests.ics`;
  const webcal = feed.replace(/^https?:/, "webcal:");
  const google = `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`;
  const only = (site: string) => `${webcal}?only=${site}`;
  const now = state.checkedAt;
  const rounds = [...state.live, ...state.upcoming];
  const counts: Record<Tab, number> = { codeforces: rounds.length, atcoder: atcoder.length, minidivs: divs.length };
  const liveIn: Record<Tab, boolean> = {
    codeforces: rounds.some((c) => c.start <= now),
    atcoder: atcoder.some((c) => c.start <= now),
    minidivs: divs.some((d) => d.status === "running"),
  };

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="happy" size={64} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">CONTESTS</h1>
          <p className="font-term text-xl text-acm-dark">&gt; upcoming Codeforces rounds, AtCoder contests and PSUT Mini Divs. never miss one again.</p>
        </div>
      </div>

      <nav aria-label="Contest sites" data-tour="contests-tabs" className="-mx-4 overflow-x-auto px-4 pb-1">
        <ul className="flex min-w-max gap-2">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <li key={t}>
              <Link
                href={t === "codeforces" ? "/contests" : `/contests?tab=${t}`}
                aria-current={t === tab ? "page" : undefined}
                className={`flex min-h-11 items-center gap-2 border-2 border-line px-4 py-2 text-sm font-semibold ${t === tab ? "bg-navy text-paper" : "bg-panel hover:bg-sky/60"}`}
              >
                <span aria-hidden>{TABS[t].icon}</span>
                {TABS[t].label}
                <span className={`border border-current px-1.5 font-term text-base leading-tight ${t === tab ? "" : "text-ink/75"}`}>{counts[t]}</span>
                {liveIn[t] && <span className="bg-signal px-1 font-pixel text-[7px] text-white">LIVE</span>}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {tab === "codeforces" && (
        <Window title="CODEFORCES.ROUNDS" tour="contests-cf">
          {rounds.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; no rounds announced for the next two weeks.</p>
          ) : (
            <ul className="divide-y-2 divide-ink/10">
              {rounds.map((c) => {
                const running = c.start <= now;
                return (
                  <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                    <When at={c.start} live={running} />
                    <div className="min-w-0 flex-1">
                      <a href={`https://codeforces.com/contests/${c.id}`} target="_blank" rel="noreferrer" className="font-semibold hover:underline">
                        {c.name}
                      </a>
                      <div className="text-sm text-ink/75">
                        {length(c.durationSec)} · {running ? <span className="font-semibold text-signal">running now</span> : until(c.start - now)}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {running ? (
                        <Link href="/live" className="btn btn-danger">● WATCH PSUT LIVE</Link>
                      ) : (
                        <>
                          <a href={`https://codeforces.com/contestRegistration/${c.id}`} target="_blank" rel="noreferrer" className="btn btn-ghost">REGISTER ↗</a>
                          <a href={`/api/contests.ics?id=${c.id}`} className="btn btn-ghost" aria-label={`Add ${c.name} to your calendar`}>+ CALENDAR</a>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            Times are Amman time. Remind me of every round: <a href={only("codeforces")} className="chip">📅 CODEFORCES CALENDAR</a>
          </p>
        </Window>
      )}

      {tab === "atcoder" && (
        <Window title="ATCODER.CONTESTS">
          {atcoder.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; couldn&apos;t load AtCoder&apos;s schedule right now, or nothing is announced.</p>
          ) : (
            <ul className="divide-y-2 divide-ink/10">
              {atcoder.map((c) => {
                const running = c.start <= now;
                return (
                  <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                    <When at={c.start} live={running} />
                    <div className="min-w-0 flex-1">
                      <span className={`mr-2 inline-block border-2 border-line px-1.5 align-middle font-pixel text-[8px] leading-relaxed ${KIND[c.kind]}`}>{c.kind === "other" ? "AC" : c.kind}</span>
                      <a href={`https://atcoder.jp/contests/${c.id}`} target="_blank" rel="noreferrer" className="font-semibold hover:underline">
                        {c.name}
                      </a>
                      <div className="text-sm text-ink/75">
                        {length(c.durationSec)} · rated: {c.rated || "-"} · {running ? <span className="font-semibold text-signal">running now</span> : until(c.start - now)}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <a href={`https://atcoder.jp/contests/${c.id}`} target="_blank" rel="noreferrer" className="btn btn-ghost">ATCODER ↗</a>
                      {!running && (
                        <a href={`/api/contests.ics?atcoder=${c.id}`} className="btn btn-ghost" aria-label={`Add ${c.name} to your calendar`}>+ CALENDAR</a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            Times are Amman time; from atcoder.jp&apos;s list, refreshed every few hours. <a href={only("atcoder")} className="chip">📅 ATCODER CALENDAR</a>
          </p>
        </Window>
      )}

      {tab === "minidivs" && (
        <Window title="PSUT_MINI_DIVS">
          {divs.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; no Mini Divs scheduled.</p>
          ) : (
            <ul className="divide-y-2 divide-ink/10">
              {divs.map((d) => {
                const running = d.status === "running";
                return (
                  <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
                    {d.startsAt ? <When at={d.startsAt} live={running} /> : <div className="w-20 shrink-0 text-center text-sm text-ink/70">time not set</div>}
                    <div className="min-w-0 flex-1">
                      <Link href={`/minidiv/${d.id}`} className="font-semibold hover:underline">{d.title}</Link>
                      <div className="text-sm text-ink/75">
                        {d.problemCount} problems · {d.durationMin} min ·{" "}
                        {running ? <span className="font-semibold text-signal">running now</span> : d.startsAt ? until(d.startsAt.getTime() - now) : "lobby open"}
                      </div>
                    </div>
                    <Link href={`/minidiv/${d.id}`} className={running ? "btn btn-ghost" : "btn"}>{running ? "STANDINGS ▶" : "JOIN ▶"}</Link>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-3">
            <Link href="/minidiv?tab=host" className="chip">HOST A MINI DIV ▶</Link>
          </p>
        </Window>
      )}

      <Window title="REMINDERS.CFG" tour="contests-cal">
        <p className="mb-3">
          Subscribe once and your phone&apos;s calendar reminds you <strong>1 hour</strong> and <strong>10 minutes</strong> before
          every <strong>Codeforces</strong> round, <strong>AtCoder</strong> contest and PSUT Mini Div. New contests appear
          automatically. (One site only? Use the calendar link under its tab.)
        </p>
        <div className="flex flex-wrap gap-3">
          <a href={webcal} className="btn">📅 SUBSCRIBE TO ALL (APPLE / OUTLOOK)</a>
          <a href={google} target="_blank" rel="noreferrer" className="btn btn-ghost">GOOGLE CALENDAR ↗</a>
          <CopyButton text={feed} label="COPY FEED URL" />
        </div>
      </Window>
    </div>
  );
}
