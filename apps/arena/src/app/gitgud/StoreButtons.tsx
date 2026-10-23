"use client";

import { useActionState } from "react";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { buyItem, equipItem, type StoreResult } from "./store-actions";

/** Buy (with a confirmation), or put on / take off an item you own. */
export function StoreButtons({
  item,
  name,
  price,
  slot,
  owned,
  on,
  short,
}: {
  item: string;
  name: string;
  price: number;
  slot: string | null;
  owned: boolean;
  on: boolean;
  /** GP still missing, if the member can't afford it. */
  short: number;
}) {
  const [bought, buy] = useActionState<StoreResult, FormData>(buyItem, null);
  const [equipped, wear] = useActionState<StoreResult, FormData>(equipItem, null);
  const result = equipped ?? bought;
  return (
    <div className="space-y-2">
      {!owned && short > 0 ? (
        <button type="button" disabled className="btn btn-ghost cursor-not-allowed !px-3 !py-2 !text-[9px] opacity-70">
          NEED {short} MORE GP
        </button>
      ) : !owned ? (
        <form action={buy} onSubmit={(e) => !confirm(`Buy ${name} for ${price} GP? Your scoreboard points stay the same.`) && e.preventDefault()}>
          <input type="hidden" name="item" value={item} />
          <SubmitButton className="btn !px-3 !py-2 !text-[9px]" pendingText="BUYING…">
            BUY · {price} GP
          </SubmitButton>
        </form>
      ) : slot ? (
        <form action={wear}>
          <input type="hidden" name="slot" value={slot} />
          <input type="hidden" name="item" value={on ? "" : item} />
          <SubmitButton className={`btn !px-3 !py-2 !text-[9px] ${on ? "btn-ghost" : ""}`} pendingText="…">
            {on ? "✓ ON · TAKE OFF" : "PUT ON"}
          </SubmitButton>
        </form>
      ) : (
        <span className="inline-block border-2 border-ink bg-phosphor px-2 py-1 font-pixel text-[8px]">✓ YOURS</span>
      )}
      <div aria-live="polite">
        {result && !result.ok && <Flash>{result.error}</Flash>}
        {result?.ok && <Flash kind="ok">{result.message}</Flash>}
      </div>
    </div>
  );
}
