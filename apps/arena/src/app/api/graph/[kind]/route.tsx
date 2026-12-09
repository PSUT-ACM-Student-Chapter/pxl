import { and, asc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { ImageResponse } from "next/og";
import { db, problems, quests, ratingChanges, solves, users } from "@/db";
import { LEGACY_QUEST_KEY } from "@/lib/tle-legacy-rules";
import { profile } from "@/lib/boards";
import { cached } from "@/lib/cache";
import * as cf from "@/lib/cf";
import { type ContestSub, extremes, gitgudDeltas, performances, ratingBands, solveCurve, solveSpeeds, thin } from "@/lib/chart-data";
import { visibleMember } from "@/lib/filters";
import { estimatePerformance, rankIndex, signed } from "@/lib/rating-moves";
import { addDaysKey, dayKey, rankColor, weekStart } from "@/lib/scoring";
import { GRAPH_KINDS } from "@/lib/graph-kinds";
import { tagColor } from "@/lib/tag-colors";
import { buildPlot, type PlotLayout, yearTicks } from "./plot";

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
// GET /api/graph/visualrank?contest=<id> — a round's dark-mode PSUT scorecard + diverging Δ chart.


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

/** Pure-geometry SVG underneath + Satori JSX text on top (avoids resvg tofu boxes). */
function Plot({ layout }: { layout: PlotLayout }) {
  const { w, h, svg, yTicks, xTicks, labels, xLabel, yLabel, padLeft, padBottom } = layout;
  return (
    <div style={{ position: "relative", width: w, height: h, display: "flex" }}>
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
      <img src={`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`} width={w} height={h} />
      {yTicks.map((t, i) => (
        <span
          key={`y-${i}`}
          style={{
            position: "absolute",
            left: 0,
            top: Math.round(t.y - 9),
            width: padLeft - 8,
            display: "flex",
            justifyContent: "flex-end",
            fontSize: 14,
            color: "#5b5f73",
          }}
        >
          {t.label}
        </span>
      ))}
      {xTicks.map((t, i) => (
        <span
          key={`x-${i}`}
          style={{
            position: "absolute",
            left: Math.round(t.x - 45),
            top: h - padBottom + 8,
            width: 90,
            display: "flex",
            justifyContent: "center",
            fontSize: 14,
            color: "#5b5f73",
          }}
        >
          {t.label}
        </span>
      ))}
      {xLabel && (
        <span
          style={{
            position: "absolute",
            left: padLeft,
            top: h - 18,
            width: w - padLeft - 20,
            display: "flex",
            justifyContent: "center",
            fontSize: 13,
            fontWeight: 700,
            color: "#13162b",
          }}
        >
          {xLabel}
        </span>
      )}
      {yLabel && (
        <span
          style={{
            position: "absolute",
            left: -42,
            top: Math.round((h - padBottom) / 2 - 8),
            width: 110,
            display: "flex",
            justifyContent: "center",
            fontSize: 13,
            fontWeight: 700,
            color: "#13162b",
            transform: "rotate(-90deg)",
          }}
        >
          {yLabel}
        </span>
      )}
      {labels.map((l, i) => (
        <span
          key={`l-${i}`}
          style={{
            position: "absolute",
            left: Math.round(l.x),
            top: Math.round(l.y),
            fontSize: 14,
            fontWeight: 700,
            color: l.color,
            background: "rgba(245, 240, 227, 0.92)",
            border: "1px solid rgba(19, 22, 43, 0.16)",
            borderRadius: 4,
            padding: "1px 5px",
            display: "flex",
          }}
        >
          {l.text}
        </span>
      ))}
    </div>
  );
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
            layout={buildPlot({
              bands: true,
              yStep: 200,
              xTicks: yearTicks(perf[0].at, perf.at(-1)!.at),
              yLabel: "Rating",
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
            layout={buildPlot({
              bands: true,
              yStep: 200,
              yLabel: "Problem rating",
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
            <Plot layout={buildPlot({ yStep: Math.max(10, Math.ceil(rows.length / 6 / 50) * 50), yPad: 0, yLabel: "Total solves", xTicks: yearTicks(curve[0].at, curve.at(-1)!.at), series: [{ points: curve.map((c) => [c.at, c.total]), line: true, color: "#0085ca", r: 0 }] })} />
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
          <Plot layout={buildPlot({ bands: true, yStep: 200, yPad: 100, yLabel: "Problem rating", xTicks: yearTicks(dots[0][0], dots.at(-1)![0]), series: [{ points: thin(dots, 4000), color: rankColor, r: 3, opacity: 0.8 }] })} />
        )}
      </Frame>,
      options,
    );
  }

  if (kind === "howgud") {
    const done = await db
      .select({ problemRating: quests.problemRating, ratingAtRoll: quests.ratingAtRoll })
      .from(quests)
      // The old-bot GP quest (rating 0) isn't a real problem: keep it out of the chart.
      .where(and(eq(quests.userId, p.member.id), eq(quests.status, "solved"), ne(quests.problemKey, LEGACY_QUEST_KEY)));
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
    const points = history.map((h) => [h.at.getTime(), h.newRating] as [number, number]);
    const now = p.member.cfRating;
    return new ImageResponse(
      <Frame title={`${name} · rating`} subtitle={now ? `${now} now · max ${p.member.cfMaxRating ?? now}` : "unrated"}>
        {points.length < 2 ? (
          <div style={{ display: "flex", fontSize: 28, color: "#5b5f73" }}>Not enough rated contests to draw a graph yet.</div>
        ) : (
          <Plot
            layout={buildPlot({
              bands: true,
              yStep: 200,
              yPad: 100,
              yLabel: "Rating",
              xTicks: yearTicks(points[0][0], points.at(-1)![0]),
              series: [{ points, line: true, color: rankColor }],
            })}
          />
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

/** Tiny cached global metadata (~100 bytes) — never caches 40k global rows in unstable_cache. */
const cachedRoundMeta = cached(
  async (contestId: number) => {
    const changes = await cf.contestRatingChanges(contestId);
    // Throw instead of returning null so unpublished rounds are never cached.
    if (!changes.length) throw new EmptyRoundError();
    return { name: changes[0].contestName, total: changes.length };
  },
  ["graph-round-meta-v1"],
  { revalidate: 86400 },
);

/** High-contrast Codeforces rank colors tuned for dark Discord card surfaces. */
function darkRankColor(rating: number) {
  if (rating < 1200) return "#94a3b8";
  if (rating < 1400) return "#4ade80";
  if (rating < 1600) return "#22d3ee";
  if (rating < 1900) return "#60a5fa";
  if (rating < 2100) return "#c084fc";
  if (rating < 2400) return "#fbbf24";
  return "#f87171";
}

function DarkKpi({ label, value, hint, valueColor = "#f8fafc" }: { label: string; value: string; hint: string; valueColor?: string }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        minWidth: 0,
        overflow: "hidden",
        background: "#13192b",
        border: "1px solid #263253",
        borderRadius: 8,
        padding: "10px 14px",
      }}
    >
      <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: 1.2, color: "#64748b" }}>{label}</span>
      <span style={{ fontSize: 28, fontWeight: 700, color: valueColor, marginTop: 2, lineHeight: 1.1 }}>{value}</span>
      <span style={{ fontSize: 13, color: "#94a3b8", marginTop: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{hint}</span>
    </div>
  );
}

/**
 * One rated round: dark-mode PSUT scorecard (turnout, avg Δ, top performance,
 * best global place) + center-zero diverging Δ bar chart scaled to PSUT's own
 * range, designed to blend seamlessly into Discord dark embeds.
 */
async function roundChart(contestId: number) {
  // Read PSUT rows from Postgres first (always respects current visibleMember filter).
  const dbRows = await db
    .select({
      handle: users.cfHandle,
      contestName: ratingChanges.contestName,
      rank: ratingChanges.rank,
      oldRating: ratingChanges.oldRating,
      newRating: ratingChanges.newRating,
    })
    .from(ratingChanges)
    .innerJoin(users, eq(users.id, ratingChanges.userId))
    .where(and(eq(ratingChanges.contestId, contestId), visibleMember));

  let contestName = dbRows[0]?.contestName ?? "";
  let totalRated = 0;
  let rawPsut: [string, number, number, number][] = dbRows.map((r) => [r.handle!, r.rank, r.oldRating, r.newRating]);

  if (rawPsut.length > 0) {
    try {
      const meta = await cachedRoundMeta(contestId);
      contestName = meta.name;
      totalRated = meta.total;
    } catch {
      // Codeforces unavailable: render cleanly with DB rows alone.
    }
  } else {
    // Round not in Postgres yet (e.g. manual /graph visualrank): fetch once from CF without caching 40k rows.
    try {
      const changes = await cf.contestRatingChanges(contestId);
      if (!changes.length) throw new EmptyRoundError();
      contestName = changes[0].contestName;
      totalRated = changes.length;
      const members = await db.select({ handle: users.cfHandle }).from(users).where(visibleMember);
      const ours = new Set(members.map((m) => m.handle!.toLowerCase()));
      rawPsut = changes
        .filter((c) => ours.has(c.handle.toLowerCase()))
        .map((c) => [c.handle, c.rank, c.oldRating, c.newRating]);
    } catch (e) {
      const msg = e instanceof EmptyRoundError ? "No rating changes for this round (yet)." : "Codeforces didn't answer, or that round isn't rated.";
      return new ImageResponse(<Frame title={`Round ${contestId}`} subtitle=""><Note>{msg}</Note></Frame>, retrySoon);
    }
  }

  const psut = rawPsut
    .map(([handle, rank, oldRating, newRating]) => {
      const delta = newRating - oldRating;
      const perf = estimatePerformance(oldRating, newRating);
      const fromIdx = oldRating !== 0 ? rankIndex(oldRating) : -1;
      const toIdx = rankIndex(newRating);
      const move = oldRating === 0 ? "new" : toIdx > fromIdx ? "up" : toIdx < fromIdx ? "down" : null;
      return { handle, rank, oldRating, newRating, delta, perf, move };
    })
    .sort((a, b) => b.delta - a.delta || a.rank - b.rank);

  const title = contestName.length > 52 ? `${contestName.slice(0, 50)}…` : contestName;
  const ratedBadge = totalRated > 0 ? `${totalRated.toLocaleString("en-US")} rated · ${psut.length} PSUT` : `${psut.length} PSUT`;

  if (!psut.length) {
    return new ImageResponse(
      <div style={{ width: W, height: 320, display: "flex", flexDirection: "column", background: "#0d111d", border: "4px solid #263253", fontFamily: "Geist", color: "#e2e8f0" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "#141c33", borderBottom: "2px solid #263253", padding: "14px 24px" }}>
          <span style={{ fontSize: 23, fontWeight: 700, color: "#f8fafc" }}>{title}</span>
          <span style={{ fontSize: 15, color: "#93c5fd", background: "#1e293b", border: "1px solid #334155", borderRadius: 6, padding: "4px 12px" }}>
            {ratedBadge}
          </span>
        </div>
        <div style={{ display: "flex", flex: 1, alignItems: "center", justifyContent: "center", fontSize: 24, color: "#94a3b8" }}>
          No PSUT members were rated in this round.
        </div>
      </div>,
      { width: W, height: 320, headers: { "cache-control": "public, max-age=60, s-maxage=300" } },
    );
  }

  const gained = psut.filter((m) => m.delta > 0).length;
  const lost = psut.filter((m) => m.delta < 0).length;
  const netDelta = psut.reduce((acc, m) => acc + m.delta, 0);
  const avgDelta = Math.round(netDelta / psut.length);
  const topPerf = psut.reduce((best, m) => (m.perf > best.perf ? m : best), psut[0]);
  const bestPlace = psut.reduce((best, m) => (m.rank < best.rank ? m : best), psut[0]);
  const bestPlaceHint =
    totalRated > 0
      ? (() => {
          const topPct = Math.max(0.1, (bestPlace.rank / totalRated) * 100);
          return `Top ${topPct < 10 ? `${topPct.toFixed(1)}%` : `${Math.round(topPct)}%`} · ${bestPlace.handle}`;
        })()
      : bestPlace.handle;

  const MAX_ROWS = 12;
  const visible = psut.slice(0, MAX_ROWS);
  const overflow = psut.length - visible.length;
  const maxAbs = Math.max(20, ...psut.map((m) => Math.abs(m.delta)));
  const cardH = Math.max(380, 232 + visible.length * 44 + (overflow > 0 ? 34 : 0));

  return new ImageResponse(
    <div
      style={{
        width: W,
        height: cardH,
        display: "flex",
        flexDirection: "column",
        background: "#0d111d",
        border: "4px solid #263253",
        fontFamily: "Geist",
        color: "#e2e8f0",
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          background: "#141c33",
          borderBottom: "2px solid #263253",
          padding: "14px 24px",
        }}
      >
        <span style={{ fontSize: 22, fontWeight: 700, color: "#f8fafc" }}>{title}</span>
        <span
          style={{
            display: "flex",
            alignItems: "center",
            fontSize: 15,
            fontWeight: 600,
            color: "#93c5fd",
            background: "#1e293b",
            border: "1px solid #334155",
            borderRadius: 6,
            padding: "4px 12px",
            flexShrink: 0,
          }}
        >
          {ratedBadge}
        </span>
      </div>

      {/* KPI Strip */}
      <div style={{ display: "flex", padding: "16px 24px 12px", gap: 12 }}>
        <DarkKpi label="TURNOUT" value={String(psut.length)} hint={`▲${gained} gained · ▼${lost} lost`} />
        <DarkKpi
          label="CLUB AVG Δ"
          value={signed(avgDelta)}
          valueColor={avgDelta > 0 ? "#4ade80" : avgDelta < 0 ? "#f87171" : "#e2e8f0"}
          hint={`net ${signed(netDelta)} across club`}
        />
        <DarkKpi label="TOP PERF" value={String(topPerf.perf)} valueColor={darkRankColor(topPerf.perf)} hint={topPerf.handle} />
        <DarkKpi label="BEST PLACE" value={`#${bestPlace.rank}`} valueColor="#38bdf8" hint={bestPlaceHint} />
      </div>

      {/* Column headers */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          padding: "4px 34px 6px",
          gap: 12,
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: 1.2,
          color: "#64748b",
        }}
      >
        <span style={{ width: 68 }}>PLACE</span>
        <span style={{ width: 228 }}>MEMBER</span>
        <span style={{ flex: 1, display: "flex", justifyContent: "center" }}>RATING CHANGE (Δ)</span>
        <span style={{ width: 68, display: "flex", justifyContent: "flex-end" }}>DELTA</span>
        <span style={{ width: 108, display: "flex", justifyContent: "flex-end" }}>EST. PERF</span>
      </div>

      {/* Diverging Δ rows */}
      <div style={{ display: "flex", flexDirection: "column", flex: 1, padding: "0 24px 14px", gap: 4 }}>
        {visible.map((m, i) => {
          const pct = Math.min(100, Math.round((Math.abs(m.delta) / maxAbs) * 100));
          const up = m.delta >= 0;
          return (
            <div
              key={m.handle}
              style={{
                display: "flex",
                alignItems: "center",
                height: 40,
                padding: "0 10px",
                gap: 12,
                borderRadius: 6,
                background: i % 2 === 0 ? "rgba(30, 41, 59, 0.5)" : "rgba(19, 25, 43, 0.25)",
              }}
            >
              <span style={{ width: 68, fontSize: 15, color: "#94a3b8" }}>#{m.rank}</span>

              <div style={{ display: "flex", flexDirection: "column", width: 228, minWidth: 0, overflow: "hidden" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                  <span
                    style={{
                      minWidth: 0,
                      fontSize: 16,
                      fontWeight: 700,
                      color: darkRankColor(m.newRating),
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {m.handle}
                  </span>
                  {m.move === "up" && (
                    <span style={{ flexShrink: 0, whiteSpace: "nowrap", fontSize: 10, fontWeight: 700, color: "#052e16", background: "#4ade80", borderRadius: 4, padding: "1px 5px" }}>
                      ▲ UP
                    </span>
                  )}
                  {m.move === "down" && (
                    <span style={{ flexShrink: 0, whiteSpace: "nowrap", fontSize: 10, fontWeight: 700, color: "#450a0a", background: "#f87171", borderRadius: 4, padding: "1px 5px" }}>
                      ▼ DN
                    </span>
                  )}
                  {m.move === "new" && (
                    <span style={{ flexShrink: 0, whiteSpace: "nowrap", fontSize: 10, fontWeight: 700, color: "#082f49", background: "#38bdf8", borderRadius: 4, padding: "1px 5px" }}>
                      NEW
                    </span>
                  )}
                </div>
                <span style={{ fontSize: 12, color: "#94a3b8", lineHeight: 1.1 }}>
                  {m.oldRating} → {m.newRating}
                </span>
              </div>

              {/* Center-zero diverging bar */}
              <div style={{ display: "flex", flex: 1, height: 24, alignItems: "center" }}>
                <div style={{ display: "flex", width: "50%", height: "100%", justifyContent: "flex-end", alignItems: "center", paddingRight: 3 }}>
                  {!up && (
                    <div
                      style={{
                        width: `${Math.max(5, pct)}%`,
                        height: 16,
                        background: "#ef4444",
                        borderRadius: "4px 0 0 4px",
                      }}
                    />
                  )}
                </div>
                <div style={{ width: 2, height: 24, background: "#475569" }} />
                <div style={{ display: "flex", width: "50%", height: "100%", justifyContent: "flex-start", alignItems: "center", paddingLeft: 3 }}>
                  {up && m.delta > 0 && (
                    <div
                      style={{
                        width: `${Math.max(5, pct)}%`,
                        height: 16,
                        background: "#22c55e",
                        borderRadius: "0 4px 4px 0",
                      }}
                    />
                  )}
                </div>
              </div>

              <span
                style={{
                  width: 68,
                  display: "flex",
                  justifyContent: "flex-end",
                  fontSize: 17,
                  fontWeight: 700,
                  color: m.delta > 0 ? "#4ade80" : m.delta < 0 ? "#f87171" : "#94a3b8",
                }}
              >
                {signed(m.delta)}
              </span>

              <div style={{ display: "flex", width: 108, justifyContent: "flex-end", alignItems: "center", gap: 6 }}>
                <span style={{ width: 9, height: 9, borderRadius: 5, background: darkRankColor(m.perf) }} />
                <span style={{ fontSize: 14, color: "#cbd5e1" }}>{m.perf}</span>
              </div>
            </div>
          );
        })}

        {overflow > 0 && (
          <div style={{ display: "flex", justifyContent: "center", paddingTop: 6, fontSize: 13, color: "#64748b" }}>
            +{overflow} more PSUT member{overflow === 1 ? "" : "s"} on PXL Arena
          </div>
        )}
      </div>
    </div>,
    { width: W, height: cardH, headers: { "cache-control": "public, max-age=1800, s-maxage=3600, stale-while-revalidate=86400" } },
  );
}


