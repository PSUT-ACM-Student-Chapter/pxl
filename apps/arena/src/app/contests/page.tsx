import { asc, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { db, minidivs } from "@/db";
import { CopyButton } from "@/components/CopyButton";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { baseUrl } from "@/lib/base-url";
import { contestsState } from "@/lib/live";

export const metadata: Metadata = { title: "Contests · PXL Arena" };

const whenFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Amman" });

function until(ms: number) {
  const m = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return d ? `in ${d}d ${h}h` : h ? `in ${h}h ${m % 60}m` : `in ${m}m`;
}

export default async function ContestsPage() {
  const [state, base] = await Promise.all([contestsState(), baseUrl()]);
  const divs = await db
    .select()
    .from(minidivs)
    .where(inArray(minidivs.status, ["lobby", "running"]))
    .orderBy(asc(minidivs.startsAt));
  const feed = `${base}/api/contests.ics`;
  const webcal = feed.replace(/^https?:/, "webcal:");
  const google = `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`;
  const now = state.checkedAt;
  const rounds = [...state.live, ...state.upcoming];

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="happy" size={64} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-navy sm:text-xl">CONTESTS</h1>
          <p className="font-term text-xl text-acm-dark">&gt; upcoming Codeforces rounds and PSUT Mini Divs. never miss a div again.</p>
        </div>
      </div>

      <Window title="REMINDERS.CFG">
        <p className="mb-3">
          Subscribe once and your phone&apos;s calendar reminds you <strong>1 hour</strong> and <strong>10 minutes</strong> before
          every Codeforces round and PSUT Mini Div. New rounds appear automatically.
        </p>
        <div className="flex flex-wrap gap-3">
          <a href={webcal} className="btn">📅 SUBSCRIBE (APPLE / OUTLOOK)</a>
          <a href={google} target="_blank" rel="noreferrer" className="btn btn-ghost">GOOGLE CALENDAR ↗</a>
          <CopyButton text={feed} label="COPY FEED URL" />
        </div>
      </Window>

      <Window title="CODEFORCES.ROUNDS">
        {rounds.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no rounds announced for the next two weeks.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {rounds.map((c) => {
              const running = c.start <= now;
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <a href={`https://codeforces.com/contests/${c.id}`} target="_blank" rel="noreferrer" className="font-semibold hover:underline">
                      {c.name}
                    </a>
                    <div className="text-sm text-ink/70">
                      {whenFmt.format(c.start)} (Amman) · {Math.round(c.durationSec / 60)} min ·{" "}
                      {running ? <span className="font-semibold text-signal">LIVE NOW</span> : until(c.start - now)}
                    </div>
                  </div>
                  {running ? (
                    <Link href="/live" className="btn btn-danger">● WATCH PSUT LIVE</Link>
                  ) : (
                    <>
                      <a href={`https://codeforces.com/contestRegistration/${c.id}`} target="_blank" rel="noreferrer" className="btn btn-ghost">REGISTER ↗</a>
                      <a href={`/api/contests.ics?id=${c.id}`} className="btn btn-ghost" aria-label={`Add ${c.name} to your calendar`}>+ CALENDAR</a>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Window>

      <Window title="PSUT_MINI_DIVS">
        {divs.length === 0 ? (
          <p className="font-term text-xl text-ink/70">
            &gt; no Mini Divs scheduled. <Link href="/minidiv" className="text-acm-dark underline">host one ▶</Link>
          </p>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {divs.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <Link href={`/minidiv/${d.id}`} className="font-semibold hover:underline">{d.title}</Link>
                  <div className="text-sm text-ink/70">
                    {d.startsAt ? `${whenFmt.format(d.startsAt)} (Amman)` : "time not set"} · {d.problemCount} problems · {d.durationMin} min
                    {d.status === "running" && <span className="font-semibold text-signal"> · RUNNING</span>}
                  </div>
                </div>
                <Link href={`/minidiv/${d.id}`} className="btn btn-ghost">{d.status === "running" ? "STANDINGS ▶" : "JOIN ▶"}</Link>
              </li>
            ))}
          </ul>
        )}
      </Window>
    </div>
  );
}
