"use client";

import { useState } from "react";
import { type Committee, PlayerCard } from "./PlayerCard";

export type { Committee, Member } from "./PlayerCard";

/** Every past committee since 2014, one year at a time. */
export function PastCommittees({ committees }: { committees: Committee[] }) {
  const [year, setYear] = useState(committees[0].year);
  const c = committees.find((x) => x.year === year)!;
  return (
    <div>
      <div role="tablist" aria-label="Committee year" className="flex flex-wrap gap-2">
        {committees.map((x) => (
          <button
            key={x.year}
            role="tab"
            aria-selected={x.year === year}
            onClick={() => setYear(x.year)}
            className={`border-2 border-ink px-2.5 py-1.5 font-pixel text-[9px] ${x.year === year ? "bg-navy text-paper" : "bg-white hover:bg-sky"}`}
          >
            {x.year}–{String(x.year + 1).slice(2)}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
        {c.members.map((m) => (
          <PlayerCard key={m.name + m.role} m={m} small />
        ))}
      </div>
    </div>
  );
}
