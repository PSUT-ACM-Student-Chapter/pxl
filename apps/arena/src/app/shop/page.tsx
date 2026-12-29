import type { Metadata } from "next";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { requireMember } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { checkFeature } from "@/lib/policy";
import { weekStart } from "@/lib/scoring";
import { catFeedingStats, goalProgress, gpPerGitgud, itemOwnershipStats, ownedItems, shopCatalog, wallet } from "@/lib/shop";
import { CatShopSection } from "./CatShopSection";
import { ShopFloor } from "./ShopFloor";

export const metadata: Metadata = { title: "Shop · PXL Arena" };

/**
 * The PXL shop: spend multi-source Arena GP (Gitgud, Daily Gud, HIIT, Duels &
 * Contests) on outlines, name colors, glows, icons, titles, solve celebrations,
 * skins, banners, backdrops, badges, and Cat Shop companions/treats.
 */
export default async function ShopPage() {
  const me = await requireMember();
  const gate = await checkFeature("shop");
  if (!gate.visible) return <FeatureUnavailable title="GP Shop" decision={gate} />;
  const [money, owned, progress, perGitgud, feedStats, ownership, nowMs] = await Promise.all([
    wallet(me.id),
    ownedItems(me.id),
    goalProgress(me.id),
    gpPerGitgud(me.id),
    catFeedingStats(me.id),
    itemOwnershipStats(),
    serverNow(),
  ]);
  const nowDate = new Date(nowMs);
  const catalog = shopCatalog(nowDate);
  const shopItemIds = new Set(catalog.map((i) => i.id));
  const ownedList = [...owned];
  const floorOwned = ownedList.filter((id) => shopItemIds.has(id));
  // Next Sunday midnight (Amman time) when the Weekly Drop rotates.
  const nextDropMs = weekStart(nowDate).getTime() + 7 * 86_400_000;
  const pinnedItemId = me.shopPrefs?.pinnedItemId && !owned.has(me.shopPrefs.pinnedItemId) ? me.shopPrefs.pinnedItemId : null;
  const packagePity = Math.max(0, Number(me.shopPrefs?.packagePity ?? 0) || 0);

  return (
    <div className="space-y-6">
      <FeatureReadOnlyBanner title="GP Shop" decision={gate} />
      <CatShopSection
        balance={money.balance}
        ownedIds={ownedList}
        initialWardrobe={me.catWardrobe ?? {}}
        feedingStats={feedStats}
        writable={gate.writable}
      />
      <ShopFloor
        handle={me.cfHandle}
        rating={me.cfRating}
        equipped={me.equipped}
        wallet={money}
        owned={floorOwned}
        progress={progress}
        perGitgud={perGitgud}
        items={catalog}
        ownershipPct={ownership.pctByItem}
        pinnedItemId={pinnedItemId}
        packagePity={packagePity}
        nextDropMs={nextDropMs}
        serverNowMs={nowMs}
        writable={gate.writable}
      />
    </div>
  );
}
