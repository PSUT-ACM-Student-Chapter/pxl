"use client";

import { useState } from "react";

// The TLE sheet's "pick from a range" form. "To" stays locked until "from" is
// chosen, and then only offers ratings at or above it, so the range always
// reads left to right.
export function SheetRange({ ratings, rating, from, to }: { ratings: number[]; rating: number; from?: number; to?: number }) {
  const [lo, setLo] = useState<number | null>(from ?? null);
  const [hi, setHi] = useState<number | null>(to ?? null);

  return (
    <form method="get" action="/gitgud" className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="tab" value="sheet" />
      <input type="hidden" name="r" value={rating} />
      <input type="hidden" name="pick" value="1" />
      <div>
        <label className="label block" htmlFor="sheet-from">Rating from</label>
        <select
          id="sheet-from"
          name="from"
          required
          value={lo ?? ""}
          onChange={(e) => {
            const v = Number(e.target.value);
            setLo(v);
            if (hi === null || hi < v) setHi(v);
          }}
          className="field mt-1 w-auto"
        >
          <option value="" disabled>pick</option>
          {ratings.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </div>
      <div>
        <label className="label block" htmlFor="sheet-to">to</label>
        <select
          id="sheet-to"
          name="to"
          required
          disabled={lo === null}
          value={hi ?? ""}
          onChange={(e) => setHi(Number(e.target.value))}
          title={lo === null ? "Choose \"from\" first" : undefined}
          className="field mt-1 w-auto disabled:cursor-not-allowed disabled:opacity-50"
        >
          {lo === null && <option value="">—</option>}
          {ratings.filter((r) => lo !== null && r >= lo).map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </div>
      <button type="submit" disabled={lo === null} className="btn btn-danger">▶ PICK FROM THIS RANGE</button>
    </form>
  );
}
