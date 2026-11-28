import { and, eq, gte } from "drizzle-orm";
import { db, minidivs } from "@/db";
import { atcoderUpcoming } from "@/lib/atcoder";
import { baseUrl } from "@/lib/base-url";
import { type CalEvent, calendar } from "@/lib/ical";
import { contestsState } from "@/lib/live";

// Subscribable calendar (webcal://…/api/contests.ics) of upcoming Codeforces
// rounds, AtCoder contests and PSUT Mini Divs, each with alarms 1 h and 10 min
// before. Options:
//   ?only=codeforces | atcoder   one site only
//   ?id=<cf contest id>          a single Codeforces round ("add to calendar")
//   ?atcoder=<contest id>        a single AtCoder contest
export async function GET(request: Request) {
  const base = await baseUrl();
  const params = new URL(request.url).searchParams;
  const cfId = Number(params.get("id")) || null;
  const acId = params.get("atcoder");
  const only = params.get("only");
  const single = Boolean(cfId || acId);
  const wantCf = !acId && only !== "atcoder";
  const wantAc = !cfId && only !== "codeforces";
  const now = Date.now();
  const events: CalEvent[] = [];

  if (wantCf) {
    const state = await contestsState();
    for (const c of [...state.live, ...state.upcoming]) {
      if (c.start + c.durationSec * 1000 <= now || (cfId && c.id !== cfId)) continue;
      events.push({
        uid: `cf-${c.id}@pxl-arena`,
        title: c.name,
        start: new Date(c.start),
        durationSec: c.durationSec,
        url: `https://codeforces.com/contests/${c.id}`,
        description: `Register: https://codeforces.com/contestRegistration/${c.id}\nWatch PSUT live: ${base}/live`,
      });
    }
  }

  if (wantAc) {
    for (const c of await atcoderUpcoming()) {
      if (acId && c.id !== acId) continue;
      events.push({
        uid: `atcoder-${c.id}@pxl-arena`,
        title: c.name,
        start: new Date(c.start),
        durationSec: c.durationSec,
        url: `https://atcoder.jp/contests/${c.id}`,
        description: `AtCoder · rated: ${c.rated || "-"}\nhttps://atcoder.jp/contests/${c.id}`,
      });
    }
  }

  if (!single && !only) {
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

  const name = only === "atcoder" ? "AtCoder contests · PXL Arena" : only === "codeforces" ? "Codeforces rounds · PXL Arena" : "Contests · PXL Arena";
  const file = acId ? `atcoder-${acId}` : cfId ? `codeforces-${cfId}` : only ? `${only}-contests` : "contests";
  return new Response(calendar(name, events.sort((a, b) => a.start.getTime() - b.start.getTime())), {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `${single ? "attachment" : "inline"}; filename="${file.replace(/[^a-z0-9-]/gi, "")}.ics"`,
      "cache-control": "public, max-age=900, s-maxage=900, stale-while-revalidate=3600",
    },
  });
}
