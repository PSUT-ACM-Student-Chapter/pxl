import { and, eq, gte } from "drizzle-orm";
import { db, minidivs } from "@/db";
import { baseUrl } from "@/lib/base-url";
import { type CalEvent, calendar } from "@/lib/ical";
import { contestsState } from "@/lib/live";

// Subscribable calendar (webcal://…/api/contests.ics) of upcoming Codeforces
// rounds and scheduled PSUT Mini Divs, each with alarms 1 h and 10 min before.
// ?id=<contestId> returns a single round instead (an "add to calendar" file).
export async function GET(request: Request) {
  const base = await baseUrl();
  const id = Number(new URL(request.url).searchParams.get("id")) || null;
  const state = await contestsState();
  const now = Date.now();
  const events: CalEvent[] = [...state.live, ...state.upcoming]
    .filter((c) => c.start + c.durationSec * 1000 > now && (!id || c.id === id))
    .map((c) => ({
      uid: `cf-${c.id}@pxl-arena`,
      title: c.name,
      start: new Date(c.start),
      durationSec: c.durationSec,
      url: `https://codeforces.com/contests/${c.id}`,
      description: `Register: https://codeforces.com/contestRegistration/${c.id}\nWatch PSUT live: ${base}/live`,
    }));

  if (!id) {
    const divs = await db
      .select()
      .from(minidivs)
      .where(and(eq(minidivs.status, "lobby"), gte(minidivs.startsAt, new Date())));
    for (const d of divs) {
      events.push({
        uid: `minidiv-${d.id}@pxl-arena`,
        title: `PSUT Mini Div: ${d.title}`,
        start: d.startsAt!,
        durationSec: d.durationMin * 60,
        url: `${base}/minidiv/${d.id}`,
      });
    }
  }

  const body = calendar("Codeforces rounds · PXL Arena", events);
  return new Response(body, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `${id ? "attachment" : "inline"}; filename="${id ? `codeforces-${id}` : "codeforces-rounds"}.ics"`,
      "cache-control": "public, max-age=900",
    },
  });
}
