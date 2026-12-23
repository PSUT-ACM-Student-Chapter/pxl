// Official ICPC Tools-compatible `awards.json` generator.
// Emits winner, gold/silver/bronze medals, first-to-solve awards per problem,
// and optional custom ceremony prizes (strictly official teams for medals & FTS).

/**
 * Compute ICPC CLICS-compatible awards from a resolved dataset.
 */
export function buildClicsAwards(dataset, opts = {}) {
  const goldCount = Math.max(0, Number.isFinite(opts.gold) ? opts.gold : 1);
  const silverCount = Math.max(0, Number.isFinite(opts.silver) ? opts.silver : 2);
  const bronzeCount = Math.max(0, Number.isFinite(opts.bronze) ? opts.bronze : 3);

  const awards = [];
  const usedIds = new Set();
  const pushAward = (award) => {
    if (!award.id || usedIds.has(award.id) || award.team_ids.length === 0) return;
    usedIds.add(award.id);
    awards.push(award);
  };

  // Only official ranked teams (`rank > 0` and `solved > 0`) are eligible for official medals.
  const rankedOfficialSolved = dataset.finalRows.filter(
    (r) => (!r.category || r.category === "official") && r.rank > 0 && r.solved > 0,
  );

  // 1. Contest Winner
  if (rankedOfficialSolved.length > 0) {
    const topRank = rankedOfficialSolved[0].rank;
    const winners = rankedOfficialSolved.filter((r) => r.rank === topRank);
    pushAward({
      id: "winner",
      citation: "Contest Champion",
      team_ids: winners.map((w) => w.teamId),
    });
  }

  // 2. Gold, Silver, Bronze medals (honoring exact rank cutoffs & ties)
  const goldTeams = [];
  const silverTeams = [];
  const bronzeTeams = [];
  const silverEnd = goldCount + silverCount;
  const bronzeEnd = silverEnd + bronzeCount;

  for (const row of rankedOfficialSolved) {
    if (goldCount > 0 && row.rank <= goldCount) goldTeams.push(row.teamId);
    else if (silverCount > 0 && row.rank > goldCount && row.rank <= silverEnd) silverTeams.push(row.teamId);
    else if (bronzeCount > 0 && row.rank > silverEnd && row.rank <= bronzeEnd) bronzeTeams.push(row.teamId);
  }

  pushAward({ id: "gold-medal", citation: "Gold Medal", team_ids: goldTeams });
  pushAward({ id: "silver-medal", citation: "Silver Medal", team_ids: silverTeams });
  pushAward({ id: "bronze-medal", citation: "Bronze Medal", team_ids: bronzeTeams });

  // 3. First to Solve per problem (official teams only)
  for (const prob of dataset.problems) {
    const ftsTeamIds = [];
    for (const row of rankedOfficialSolved) {
      const cell = row.problems.find((c) => c.problemId === prob.id);
      if (cell?.solved && cell.firstToSolve) {
        ftsTeamIds.push(row.teamId);
      }
    }
    pushAward({
      id: `first-to-solve-${prob.id}`,
      citation: `First to Solve Problem ${prob.letter}`,
      team_ids: ftsTeamIds,
    });
  }

  // 4. Optional custom ceremony awards from --awards-config JSON
  if (Array.isArray(opts.customAwards)) {
    for (const item of opts.customAwards) {
      if (!item || typeof item !== "object") continue;
      const id = String(item.id ?? "").trim();
      const citation = String(item.citation ?? "").trim();
      const teamIds = Array.isArray(item.team_ids)
        ? [...new Set(item.team_ids.map((v) => String(v ?? "").trim()).filter(Boolean))]
        : [];
      if (id && citation && teamIds.length > 0) {
        pushAward({ id, citation, team_ids: teamIds });
      }
    }
  }

  return awards;
}
