import type { Metadata } from "next";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { requireMember } from "@/lib/auth";
import { checkFeature } from "@/lib/policy";
import { catFeedingStats, goalProgress, gpPerGitgud, ownedItems, shopCatalog, wallet } from "@/lib/shop";
import { CatShopSection } from "./CatShopSection";
import { ShopFloor } from "./ShopFloor";

export const metadata: Metadata = { title: "Shop · PXL Arena" };

/**
 * The PXL shop, reached from your profile: spend GIT GUD points on outlines,
 * name colors, glows, icons, titles, skins, banners, badges, and Cat Shop
 * treats, outfits, toys & ultra-rare legendary cats.
 */
export default async function ShopPage() {
  const me = await requireMember();
  const gate = await checkFeature("shop");
  if (!gate.visible) return <FeatureUnavailable title="GP Shop" decision={gate} />;
  const [money, owned, progress, perGitgud, feedStats] = await Promise.all([
    wallet(me.id),
    ownedItems(me.id),
    goalProgress(me.id),
    gpPerGitgud(me.id),
    catFeedingStats(me.id),
  ]);
  const catalog = shopCatalog();
  const shopItemIds = new Set(catalog.map((i) => i.id));
  const ownedList = [...owned];
  const floorOwned = ownedList.filter((id) => shopItemIds.has(id));
  return (
    <div className="space-y-6">
      <FeatureReadOnlyBanner title="GP Shop" decision={gate} />
      <CatShopSection
        balance={money.balance}
        ownedIds={ownedList}
        initialWardrobe={me.catWardrobe ?? {}}
        feedingStats={feedStats}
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
      />
    </div>
  );
}
