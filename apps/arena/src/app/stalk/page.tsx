import type { Metadata } from "next";
import { Pxl } from "@/components/Pxl";
import * as cf from "@/lib/cf";
import { serverNow } from "@/lib/clock";
import { stalk } from "@/lib/stalk";
import { type StalkPayload, StalkView } from "./StalkView";

export const metadata: Metadata = { title: "Stalk · PXL Arena" };

// TLE's ;stalk: what has someone solved? (Also the PXL bot's /stalk.)
// Solves are loaded once per handle; sorting, rating/tag filtering and
// pagination run client-side in StalkView without re-hitting the DB or CF API.

export default async function StalkPage({ searchParams }: PageProps<"/stalk">) {
  const sp = await searchParams;
  const handle = typeof sp.handle === "string" ? sp.handle.trim() : "";
  const sort = sp.sort === "hardest" ? "hardest" : "recent";
  const from = Number(sp.from) || 0;
  const to = Number(sp.to) || 4000;
  const tag = typeof sp.tag === "string" ? sp.tag : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const raw = handle && cf.HANDLE_RE.test(handle) ? await stalk(handle) : null;
  const data: StalkPayload | null =
    !raw
      ? null
      : "error" in raw
        ? raw
        : {
            handle: raw.handle,
            rating: raw.rating,
            member: raw.member,
            solves: raw.solves.map((s) => ({
              key: s.key,
              name: s.name,
              rating: s.rating,
              tags: s.tags,
              at: s.at.toISOString(),
            })),
          };

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="wow" size={64} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">STALK</h1>
          <p className="font-term text-xl text-acm-dark">&gt; what has someone been solving? works for any Codeforces handle.</p>
        </div>
      </div>

      <StalkView
        key={handle.toLowerCase()}
        initialHandle={handle}
        initialSort={sort}
        initialFrom={from}
        initialTo={to}
        initialTag={tag}
        initialPage={page}
        data={data}
        nowMs={await serverNow()}
      />
    </div>
  );
}
