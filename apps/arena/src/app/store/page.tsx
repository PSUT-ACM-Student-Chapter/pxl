import type { Metadata } from "next";
import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { StoreTab } from "./StoreTab";

export const metadata: Metadata = { title: "Store · PXL Arena" };

/** The GIT GUD store: spend the GP you've earned on looks and perks (your account menu links here). */
export default async function StorePage() {
  const me = await requireUser();
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Pxl mood="happy" size={56} />
        <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">STORE</h1>
      </div>
      {me.cfHandle ? (
        <StoreTab me={{ id: me.id, cfHandle: me.cfHandle, cfRating: me.cfRating, equipped: me.equipped }} />
      ) : (
        <Window title="NO_HANDLE.ERR">
          <p className="flex flex-wrap items-center gap-3">
            <Link href="/me" className="btn">
              LINK YOUR HANDLE ▶
            </Link>{" "}
            to earn and spend GP.
          </p>
        </Window>
      )}
    </div>
  );
}
