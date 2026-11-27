import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { ImageResponse } from "next/og";
import { db, problems, quests, ratingChanges, solves, users } from "@/db";
import { profile } from "@/lib/boards";
import { cached } from "@/lib/cache";
import * as cf from "@/lib/cf";
import { type ContestSub, extremes, gitgudDeltas, performances, ratingBands, solveCurve, solveSpeeds, thin } from "@/lib/chart-data";
import { visibleMember } from "@/lib/filters";
import { addDaysKey, dayKey, RANKS, rankColor, weekStart } from "@/lib/scoring";
import { GRAPH_KINDS } from "@/lib/graph-kinds";
import { tagColor } from "@/lib/tag-colors";
import { plotSvg, yearTicks } from "./plot";

// GET /api/graph/<kind>?handle=<cf handle> — a member's chart as a PNG, for the
// PXL bot's /graph command (Discord shows it inside the message). Same data
// and colors as the profile page; hidden members get 404.
//   rating      rating history, with the rank color bands behind it
//   perf        performance per round (the TLE bot's ;plot perf)
//   extreme     per round: hardest problem solved, easiest left unsolved (Codeforces call)
//   speed       average minutes per problem rating in rounds (Codeforces call)
//   difficulty  solves per problem rating, colored by rank
//   scatter     every solve: when, and how hard
//   curve       total solved over time
//   tags        top 10 topics
//   activity    solves per week, last 26 weeks
//   howgud      solved gitguds by how far above the member's rating they were
// GET /api/graph/distrib — PSUT members per 100-rating band.
// GET /api/graph/visualrank?contest=<id> — a round's rating changes by place, PSUT members marked.


const W = 1000;
const H = 520;
const INK = "#13162b";
const PAPER = "#f5f0e3";
const NAVY = "#0b1f4b";

function Frame({ title, subtitle, children }: { title: string; subtitle: React.ReactNode; children: React.ReactNode }) {
  return (
    <div style={{ width: W, height: H, display: "flex", flexDirection: "column", background: PAPER, border: `6px solid ${INK}`, fontFamily: "Geist" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: NAVY, color: PAPER, padding: "12px 20px", fontSize: 26 }}>
        <span style={{ fontWeight: 700 }}>{title}</span>
        <span style={{ display: "flex", alignItems: "center", fontSize: 20, color: "#cfe8f7" }}>{subtitle}</span>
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

/** An SVG chart from plotSvg inside a Frame. */
function Plot({ svg }: { svg: string }) {
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img src={`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`} width={940} height={400} />;
}

/** Colored dots with labels, for the title bar. */
function Legend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <span style={{ display: "flex", alignItems: "center", gap: 18 }}>
      {items.map((i) => (
        <span key={i.label} style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <span style={{ width: 14, height: 14, borderRadius: 7, background: i.color, border: "2px solid white" }} />
          {i.label}
        </span>
      ))}
    </span>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <div style={{ display: "flex", fontSize: 28, color: "#5b5f73" }}>{children}</div>;
}

const options = { width: W, height: H, headers: { "cache-control": "public, max-age=1800, s-maxage=3600, stale-while-revalidate=86400" } };
// When Codeforces didn't answer: try again in a minute, not in ten.
const retrySoon = { width: W, height: H, headers: { "cache-control": "public, max-age=60, s-maxage=60" } };

const cachedContestSubs = cached(
  async (handle: string): Promise<ContestSub[]> =>
    (await cf.userStatus(handle))
      .filter((s) => s.contestId && s.contestId < 100000 && (s.author.participantType === "CONTESTANT" || s.author.participantType === "OUT_OF_COMPETITION"))
      .map((s) => ({ contestId: s.contestId!, index: s.problem.index, rating: s.problem.rating ?? null, ok: s.verdict === "OK", relative: s.relativeTimeSeconds })),
  ["graph-contest-subs"],
  { revalidate: 21600 },
);

export async function GET(request: Request, ctx: RouteContext<"/api/graph/[kind]">) {
  const { kind } = await ctx.params;
  const params = new URL(request.url).searchParams;
  const chart = GRAPH_KINDS.find((k) => k.id === kind);
  if (!chart) return new Response("Not found", { status: 404 });
  if (chart.scope === "club") return clubChart();
  if (chart.scope === "round") {
    const contest = Number(params.get("contest"));
    return Number.isInteger(contest) && contest > 0 && contest < 100000 ? roundChart(contest) : new Response("Not found", { status: 404 });
  }
  const handle = params.get("handle") ?? "";
  if (!handle) return new Response("Not found", { status: 404 });
  const p = await profile(handle);
  if (!p) return new Response("Not found", { status: 404 });
  const name = p.member.cfHandle!;

  if (kind === "perf") {
    const history = await db.select().from(ratingChanges).where(eq(ratingChanges.userId, p.member.id)).orderBy(asc(ratingChanges.at));
    const perf = performances(history.map((h) => ({ at: h.at.getTime(), oldRating: h.oldRating, newRating: h.newRating })));
    const best = perf.reduce((b, x) => (x.perf > b ? x.perf : b), -Infinity);
    return new ImageResponse(
      <Frame title={`${name} · performance`} subtitle={perf.length ? `best ${best} · last ${perf.at(-1)!.perf}` : "unrated"}>
        {perf.length < 2 ? (
          <Note>Not enough rated contests to draw a graph yet.</Note>
        ) : (
          <Plot
            svg={plotSvg({
              bands: true,
              yStep: 200,
              xTicks: yearTicks(perf[0].at, perf.at(-1)!.at),
              series: [
                { points: history.map((h) => [h.at.getTime(), h.newRating]), line: true, color: "#13162b", r: 0, opacity: 0.25 },
                { points: perf.map((x) => [x.at, x.perf]), line: true, color: rankColor },
              ],
            })}
          />
        )}
      </Frame>,
      options,
    );
  }

  if (kind === "extreme" || kind === "speed") {
    let subs: ContestSub[];
    try {
      subs = await cachedContestSubs(name);
    } catch {
      return new ImageResponse(<Frame title={`${name} · ${chart.label.toLowerCase()}`} subtitle=""><Note>Codeforces didn&apos;t answer. Try again in a minute.</Note></Frame>, retrySoon);
    }
    if (kind === "speed") {
      const speeds = solveSpeeds(subs);
      const solvedIn = speeds.reduce((a, s) => a + s.n, 0);
      return new ImageResponse(
        <Frame title={`${name} · minutes per problem in rounds`} subtitle={`${solvedIn} solved in rounds`}>
          {speeds.length < 2 ? (
            <Note>Not enough problems solved during rounds yet.</Note>
          ) : (
            <Bars data={speeds.map((s) => ({ label: String(s.rating), value: s.minutes, color: rankColor(s.rating) }))} every={speeds.length > 16 ? 2 : 1} />
          )}
        </Frame>,
        options,
      );
    }
    const rounds = await db.select({ contestId: ratingChanges.contestId, at: ratingChanges.at }).from(ratingChanges).where(eq(ratingChanges.userId, p.member.id)).orderBy(asc(ratingChanges.at));
    const ids = rounds.map((r) => r.contestId);
    const rated = ids.length
      ? await db.select({ contestId: problems.contestId, index: problems.index, rating: problems.rating }).from(problems).where(and(inArray(problems.contestId, ids), isNotNull(problems.rating)))
      : [];
    const byContest = new Map<number, Map<string, number>>();
    for (const r of rated) byContest.set(r.contestId, (byContest.get(r.contestId) ?? new Map()).set(r.index, r.rating!));
    const points = extremes(rounds.map((r) => ({ contestId: r.contestId, at: r.at.getTime() })), byContest, subs);
    const solvedPts = points.filter((x) => x.maxSolved != null).map((x) => [x.at, x.maxSolved!] as [number, number]);
    const unsolvedPts = points.filter((x) => x.minUnsolved != null).map((x) => [x.at, x.minUnsolved!] as [number, number]);
    return new ImageResponse(
      <Frame title={`${name} · extremes`} subtitle={<Legend items={[{ color: "#f28c28", label: "hardest solved" }, { color: "#2f6fd6", label: "easiest unsolved" }]} />}>
        {points.length < 2 ? (
          <Note>Not enough rated contests to draw a graph yet.</Note>
        ) : (
          <Plot
            svg={plotSvg({
              bands: true,
              yStep: 200,
              xTicks: yearTicks(points[0].at, points.at(-1)!.at),
              series: [
                { points: unsolvedPts, color: "#2f6fd6", r: 5 },
                { points: solvedPts, color: "#f28c28", r: 6 },
              ],
            })}
          />
        )}
      </Frame>,
      options,
    );
  }

  if (kind === "scatter" || kind === "curve") {
    const rows = await db
      .select({ at: solves.solvedAt, rating: problems.rating })
      .from(solves)
      .leftJoin(problems, eq(problems.key, solves.problemKey))
      .where(eq(solves.userId, p.member.id));
    const times = rows.map((r) => r.at.getTime());
    if (kind === "curve") {
      const curve = solveCurve(times);
      return new ImageResponse(
        <Frame title={`${name} · total solved`} subtitle={`${rows.length} solved`}>
          {curve.length < 2 ? (
            <Note>Not enough solves to draw a graph yet.</Note>
          ) : (
            <Plot svg={plotSvg({ yStep: Math.max(10, Math.ceil(rows.length / 6 / 50) * 50), yPad: 0, xTicks: yearTicks(curve[0].at, curve.at(-1)!.at), series: [{ points: curve.map((c) => [c.at, c.total]), line: true, color: "#0085ca", r: 0 }] })} />
          )}
        </Frame>,
        options,
      );
    }
    const dots = rows.filter((r) => r.rating != null).map((r) => [r.at.getTime(), r.rating!] as [number, number]).sort((a, b) => a[0] - b[0]);
    return new ImageResponse(
      <Frame title={`${name} · solves by rating`} subtitle={`${dots.length} rated problems`}>
        {dots.length < 2 ? (
          <Note>Not enough solves to draw a graph yet.</Note>
        ) : (
          <Plot svg={plotSvg({ bands: true, yStep: 200, yPad: 100, xTicks: yearTicks(dots[0][0], dots.at(-1)![0]), series: [{ points: thin(dots, 4000), color: rankColor, r: 3, opacity: 0.8 }] })} />
        )}
      </Frame>,
      options,
    );
  }

  if (kind === "howgud") {
    const done = await db
      .select({ problemRating: quests.problemRating, ratingAtRoll: quests.ratingAtRoll })
      .from(quests)
      .where(and(eq(quests.userId, p.member.id), eq(quests.status, "solved")));
    const deltas = gitgudDeltas(done);
    return new ImageResponse(
      <Frame title={`${name} · gitgud history`} subtitle={`${done.length} gitgud${done.length === 1 ? "" : "s"} solved · problem rating − your rating`}>
        {!done.length ? (
          <Note>No gitguds solved yet. Roll one on the Arena!</Note>
        ) : (
          <Bars
            data={deltas.map((d) => ({
              label: `${d.delta > 0 ? "+" : ""}${d.delta}${d.delta === -300 ? "↓" : d.delta === 500 ? "↑" : ""}`,
              value: d.n,
              color: d.delta < 0 ? "#9aa3b5" : d.delta === 0 ? "#0085ca" : "#3ddc5f",
            }))}
          />
        )}
      </Frame>,
      options,
    );
  }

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

/** PSUT members per 100-rating band, colored by rank (the TLE bot's ;plot distrib). */
async function clubChart() {
  const rows = await db.select({ rating: users.cfRating }).from(users).where(visibleMember);
  const bands = ratingBands(rows.map((r) => r.rating));
  const rated = bands.reduce((a, b) => a + b.n, 0);
  return new ImageResponse(
    <Frame title="PSUT · rating distribution" subtitle={`${rated} rated members`}>
      {bands.length < 2 ? (
        <Note>Not enough rated members yet.</Note>
      ) : (
        <Bars data={bands.map((b) => ({ label: String(b.band), value: b.n, color: rankColor(b.band) }))} every={bands.length > 16 ? 4 : 2} />
      )}
    </Frame>,
    options,
  );
}

class EmptyRoundError extends Error {}

const cachedRoundChanges = cached(
  async (contestId: number) => {
    const changes = await cf.contestRatingChanges(contestId);
    // Throw instead of returning null so unpublished rounds are never cached for 30 days.
    if (!changes.length) throw new EmptyRoundError();
    return {
      name: changes[0].contestName,
      total: changes.length,
      last: changes.reduce((m, c) => Math.max(m, c.rank), 1),
      everyone: thin(changes, 1000).map((c) => [c.rank, c.newRating - c.oldRating] as [number, number]),
      rows: changes.map((c) => [c.handle, c.rank, c.oldRating, c.newRating] as [string, number, number, number]),
    };
  },
  ["graph-visualrank"],
  { revalidate: 2592000 },
);

/** One round: every participant's rating change by place, PSUT members marked with their handle (the TLE bot's ;plot visualrank). */
async function roundChart(contestId: number) {
  let data: Awaited<ReturnType<typeof cachedRoundChanges>>;
  try {
    data = await cachedRoundChanges(contestId);
  } catch (e) {
    const msg = e instanceof EmptyRoundError ? "No rating changes for this round (yet)." : "Codeforces didn't answer, or that round isn't rated.";
    return new ImageResponse(<Frame title={`Round ${contestId}`} subtitle=""><Note>{msg}</Note></Frame>, retrySoon);
  }
  const members = await db.select({ handle: users.cfHandle }).from(users).where(visibleMember);
  const ours = new Set(members.map((m) => m.handle!.toLowerCase()));
  const psut = data.rows.filter(([h]) => ours.has(h.toLowerCase()));
  const step = [100, 200, 500, 1000, 2000, 5000].find((s) => data.last / s <= 8) ?? 10000;
  const xTicks = Array.from({ length: Math.floor(data.last / step) + 1 }, (_, i) => ({ at: Math.max(1, i * step), label: `#${Math.max(1, i * step)}` }));
  return new ImageResponse(
    <Frame title={data.name.length > 52 ? `${data.name.slice(0, 50)}…` : data.name} subtitle={`${data.total} rated · ${psut.length} from PSUT`}>
      <Plot
        svg={plotSvg({
          zero: true,
          yStep: 100,
          xTicks,
          series: [
            { points: data.everyone, color: "#9aa3b5", r: 1.6, opacity: 0.6 },
            { points: psut.map(([, r, o, n]) => [r, n - o]), color: (d) => (d >= 0 ? "#1a9e3f" : "#d7263d"), r: 6 },
          ],
          labels: psut.slice(0, 15).map(([h, r, o, n]) => ({ x: r, y: n - o, text: h, color: rankColor(n) })),
        })}
      />
    </Frame>,
    { ...options, headers: { "cache-control": "public, max-age=604800, s-maxage=2592000, stale-while-revalidate=86400" } },
  );
}

