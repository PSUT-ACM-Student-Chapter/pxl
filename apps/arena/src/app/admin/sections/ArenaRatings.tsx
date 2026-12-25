import { getArenaRatingConfig, listArenaRatingLedger } from "@/lib/arena-rating";
import { ArenaRatingsClient } from "./ArenaRatingsClient";

export async function ArenaRatings() {
  const [config, ledger] = await Promise.all([getArenaRatingConfig(), listArenaRatingLedger(50)]);
  const serialized = ledger.map((r) => ({
    id: r.id,
    sourceType: r.sourceType,
    title: r.title,
    contestClass: r.contestClass,
    weight: r.weight,
    occurredAt: r.occurredAt.toISOString(),
    status: r.status,
    ratedCount: r.ratedCount,
    semesterName: r.semesterName,
    href: r.href,
  }));
  return <ArenaRatingsClient initialConfig={config} ledger={serialized} />;
}
