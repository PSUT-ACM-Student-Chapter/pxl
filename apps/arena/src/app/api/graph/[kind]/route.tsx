import { asc, eq } from "drizzle-orm";
import { ImageResponse } from "next/og";
import { db, ratingChanges } from "@/db";
import { profile } from "@/lib/boards";
import { addDaysKey, dayKey, RANKS, rankColor, weekStart } from "@/lib/scoring";
import { GRAPH_KINDS } from "@/lib/graph-kinds";
import { tagColor } from "@/lib/tag-colors";

// GET /api/graph/<kind>?handle=<cf handle> — a member's chart as a PNG, for the
// PXL bot's /graph command (Discord shows it inside the message). Same data
// and colors as the profile page; hidden members get 404.
//   rating      rating history, with the rank color bands behind it
//   difficulty  solves per problem rating, colored by rank
//   tags        top 10 topics
//   activity    solves per week, last 26 weeks


const W = 1000;
const H = 520;
const INK = "#13162b";
const PAPER = "#f5f0e3";
const NAVY = "#0b1f4b";

function Frame({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div style={{ width: W, height: H, display: "flex", flexDirection: "column", background: PAPER, border: `6px solid ${INK}`, fontFamily: "Geist" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: NAVY, color: PAPER, padding: "12px 20px", fontSize: 26 }}>
        <span style={{ fontWeight: 700 }}>{title}</span>
        <span style={{ fontSize: 20, color: "#cfe8f7" }}>{subtitle}</span>
      </div>
      <div style={{ display: "flex", flex: 1, padding: "20px 24px 16px" }}>{children}</div>
    </div>
  );
}

/** Vertical bars with labels under them (only some labels, so they don't collide). */
function Bars({ data, every = 1 }: { data: { label: string; value: number; color: string }[]; every?: number }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const top = data.reduce((b, d) => (d.value > b.value ? d : b), data[0]);
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
      <div style={{ display: "flex", flex: 1, alignItems: "flex-end", borderBottom: `3px solid ${INK}`, gap: 3 }}>
        {data.map((d) => (
          <div key={d.label} style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", flex: 1, height: "100%" }}>
            {d === top && d.value > 0 && <span style={{ fontSize: 18, color: INK, marginBottom: 4 }}>{d.value}</span>}
            <div style={{ width: "100%", height: `${d.value ? Math.max(1.5, (d.value / max) * 88) : 0.6}%`, background: d.color, opacity: d.value ? 1 : 0.2, borderRadius: "4px 4px 0 0" }} />
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 3, marginTop: 6 }}>
        {data.map((d, i) => (
          <span key={d.label} style={{ flex: 1, fontSize: 15, color: "#5b5f73", display: "flex", justifyContent: "center" }}>
            {i % every === 0 ? d.label : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

function ratingSvg(points: { at: number; rating: number }[]) {
  const w = 940;
  const h = 400;
  const lo = Math.min(...points.map((p) => p.rating)) - 100;
  const hi = Math.max(...points.map((p) => p.rating)) + 100;
  const t0 = points[0].at;
  const t1 = Math.max(points.at(-1)!.at, t0 + 1);
  const x = (t: number) => 50 + ((t - t0) / (t1 - t0)) * (w - 70);
  const y = (r: number) => 10 + (1 - (r - lo) / (hi - lo)) * (h - 40);
  // Rank color bands behind the line, like Codeforces.
  const bands = RANKS.map((k, i) => {
    const top = Math.min(hi, RANKS[i + 1]?.min ?? 5000);
    const bottom = Math.max(lo, k.min);
    if (top <= bottom) return "";
    return `<rect x="50" y="${y(top)}" width="${w - 70}" height="${y(bottom) - y(top)}" fill="${k.color}" fill-opacity="0.14"/>`;
  }).join("");
  const ticks = [];
  for (let r = Math.ceil(lo / 200) * 200; r <= hi; r += 200) ticks.push(`<text x="44" y="${y(r) + 5}" font-size="15" text-anchor="end" fill="#5b5f73">${r}</text><line x1="50" x2="${w - 20}" y1="${y(r)}" y2="${y(r)}" stroke="#13162b" stroke-opacity="0.08"/>`);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)},${y(p.rating).toFixed(1)}`).join(" ");
  const dots = points.map((p) => `<circle cx="${x(p.at)}" cy="${y(p.rating)}" r="4.5" fill="${rankColor(p.rating)}" stroke="white" stroke-width="2"/>`).join("");
  const years = [];
  for (let yr = new Date(t0).getUTCFullYear() + 1; yr <= new Date(t1).getUTCFullYear(); yr++) {
    const t = Date.UTC(yr, 0, 1);
    years.push(`<text x="${x(t)}" y="${h - 6}" font-size="15" text-anchor="middle" fill="#5b5f73">${yr}</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${bands}${ticks.join("")}<path d="${path}" fill="none" stroke="#13162b" stroke-width="2.5"/>${dots}${years.join("")}</svg>`;
}

export async function GET(request: Request, ctx: RouteContext<"/api/graph/[kind]">) {
  const { kind } = await ctx.params;
  const handle = new URL(request.url).searchParams.get("handle") ?? "";
  if (!GRAPH_KINDS.some((k) => k.id === kind) || !handle) return new Response("Not found", { status: 404 });
  const p = await profile(handle);
  if (!p) return new Response("Not found", { status: 404 });
  const name = p.member.cfHandle!;
  const options = { width: W, height: H, headers: { "cache-control": "public, max-age=600, s-maxage=600" } };

  if (kind === "rating") {
    const history = await db.select().from(ratingChanges).where(eq(ratingChanges.userId, p.member.id)).orderBy(asc(ratingChanges.at));
    const points = history.map((h) => ({ at: h.at.getTime(), rating: h.newRating }));
    const now = p.member.cfRating;
    return new ImageResponse(
      <Frame title={`${name} · rating`} subtitle={now ? `${now} now · max ${p.member.cfMaxRating ?? now}` : "unrated"}>
        {points.length < 2 ? (
          <div style={{ display: "flex", fontSize: 28, color: "#5b5f73" }}>Not enough rated contests to draw a graph yet.</div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
          <img src={`data:image/svg+xml;base64,${Buffer.from(ratingSvg(points)).toString("base64")}`} width={940} height={400} />
        )}
      </Frame>,
      options,
    );
  }

  if (kind === "difficulty") {
    const keys = [...p.buckets.keys()];
    const lo = Math.min(800, ...keys);
    const hi = Math.max(800, ...keys);
    const data = [];
    for (let r = lo; r <= hi; r += 100) data.push({ label: String(r), value: p.buckets.get(r) ?? 0, color: rankColor(r) });
    return new ImageResponse(
      <Frame title={`${name} · solved by difficulty`} subtitle={`${p.totalSolved} solved`}>
        <Bars data={data} every={data.length > 16 ? 4 : 2} />
      </Frame>,
      options,
    );
  }

  if (kind === "tags") {
    const max = Math.max(1, ...p.tags.map(([, n]) => n));
    return new ImageResponse(
      <Frame title={`${name} · top topics`} subtitle={`${p.totalSolved} solved`}>
        <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "space-around" }}>
          {p.tags.map(([tag, n]) => (
            <div key={tag} style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <span style={{ width: 260, fontSize: tag.length > 18 ? 17 : 21, color: INK, display: "flex", justifyContent: "flex-end", whiteSpace: "nowrap" }}>{tag}</span>
              <div style={{ display: "flex", flex: 1, height: 26, background: "rgba(19,22,43,0.08)" }}>
                <div style={{ width: `${(n / max) * 100}%`, height: "100%", background: tagColor(tag), borderRadius: "0 4px 4px 0" }} />
              </div>
              <span style={{ width: 60, fontSize: 21, color: INK }}>{n}</span>
            </div>
          ))}
        </div>
      </Frame>,
      options,
    );
  }

  // activity: solves per week, the last 26 weeks
  const start = dayKey(weekStart());
  const data = Array.from({ length: 26 }, (_, i) => {
    const from = addDaysKey(start, -7 * (25 - i));
    let n = 0;
    for (let d = 0; d < 7; d++) n += p.perDay.get(addDaysKey(from, d)) ?? 0;
    return { label: from.slice(5).replace("-", "/"), value: n, color: "#0085ca" };
  });
  const total = data.reduce((a, d) => a + d.value, 0);
  return new ImageResponse(
    <Frame title={`${name} · solves per week`} subtitle={`${total} in the last 26 weeks`}>
      <Bars data={data} every={4} />
    </Frame>,
    options,
  );
}
