import type { Metadata } from "next";
import { requireMember } from "@/lib/auth";
import { goalProgress, gpPerGitgud, ownedItems, shopCatalog, wallet } from "@/lib/shop";
import { ShopFloor } from "./ShopFloor";

export const metadata: Metadata = { title: "Shop · PXL Arena" };

/**
 * The PXL shop, reached from your profile: spend GIT GUD points on outlines,
 * name colors, glows, icons, titles, skins, banners and badges. Some items
 * also need a goal (a streak, gitguds solved, a rating…) before they can be bought.
 */
export default async function ShopPage() {
  const me = await requireMember();
  const [money, owned, progress, perGitgud] = await Promise.all([wallet(me.id), ownedItems(me.id), goalProgress(me.id), gpPerGitgud(me.id)]);
  return (
    <ShopFloor
      handle={me.cfHandle}
      rating={me.cfRating}
      equipped={me.equipped}
      wallet={money}
      owned={[...owned]}
      progress={progress}
      perGitgud={perGitgud}
      items={shopCatalog()}
    />
  );
}
