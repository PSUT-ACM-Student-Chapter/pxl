import type { Metadata } from "next";
import Link from "next/link";
import { GiftPile } from "@/components/GiftPile";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireMember } from "@/lib/auth";
import { giftSeason, isDecember, monthGifts } from "@/lib/gifts";

export const metadata: Metadata = { title: "Gift pile · PXL Arena" };

// Who designed the gifts (her Arena profile and Discord name).
const DESIGNER = { name: "Sarah Al-Kayid", handle: "SKO_1", discord: "@SKO" };

const monthFmt = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * December's gift pile: every problem you solve this month is a gift with its
 * code on it, piled up here; new ones fall in. The snowflakes keep falling
 * behind (the seasonal look). Admins can preview it any month (?gifts=preview).
 */
export default async function GiftsPage({ searchParams }: PageProps<"/gifts">) {
  const me = await requireMember();
  const preview = me.isAdmin && (await searchParams).gifts === "preview";
  const open = isDecember() || preview;
  const season = giftSeason();
  const { month, gifts } = open ? await monthGifts(me.id) : { month: "", gifts: [] };
  const label = month ? monthFmt.format(new Date(`${month}-01T00:00:00Z`)).toUpperCase() : "";

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="happy" size={56} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">YOUR GIFTS{label ? ` · ${label}` : ""}</h1>
          <p className="font-term text-xl text-acm-dark">
            &gt; every problem you solve in December is a gift.{" "}
            {open ? (gifts.length ? `${gifts.length} so far. keep them coming!` : "none yet: go solve something!") : "come back in December."}
          </p>
          {/* Credit where it's due: the gift boxes (here and falling with the snowflakes) are her designs. */}
          <p className="mt-1 text-sm">
            🎨 Gift designs by{" "}
            <Link href={`/u/${DESIGNER.handle}`} className="font-semibold hover:underline">
              {DESIGNER.name}
            </Link>{" "}
            <span className="text-ink/70">({DESIGNER.discord} on Discord)</span>
          </p>
        </div>
      </div>

      {open ? (
        <Window title="GIFT_PILE.EXE" bodyClassName="p-0">
          {gifts.length === 0 ? (
            <div className="space-y-3 p-6">
              <p className="font-term text-xl text-ink/75">&gt; your pile is empty. the first accepted problem this month drops in here.</p>
              <Link href="/gitgud" className="btn">▶ ROLL A GITGUD</Link>
            </div>
          ) : (
            <GiftPile initial={gifts} month={month} handle={me.cfHandle} preview={preview} />
          )}
        </Window>
      ) : (
        <Window title="GIFT_PILE.EXE">
          <p className="font-term text-xl text-ink/75">
            &gt; the gift pile opens on December 1st
            {season.daysLeft > 0 ? `: ${season.daysLeft} day${season.daysLeft === 1 ? "" : "s"} to go` : ""}. every problem you solve that month lands here as a gift.
          </p>
        </Window>
      )}
      {open && gifts.length > 0 && (
        <p className="text-sm text-ink/70">New solves drop in a few minutes after Codeforces accepts them (this page checks every 5 minutes while it&apos;s open).</p>
      )}
    </div>
  );
}
