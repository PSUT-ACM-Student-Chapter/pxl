import { Window } from "@/components/Window";
import { recentPurchases, salesByItem, storeCatalog } from "@/lib/store";
import { eventLabel, SLOT_LABELS, storeItem } from "@/lib/store-catalog";
import { refundPurchase, saveStoreItem } from "../actions";
import { ConfirmButton } from "../forms";

const when = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Amman" });

/** The GIT GUD store: prices, hiding items, sales and refunds. */
export async function Store() {
  const [catalog, sales, recent] = await Promise.all([storeCatalog(), salesByItem(), recentPurchases(60)]);
  return (
    <div className="space-y-6">
      <p className="text-sm">
        Members spend the GIT GUD points they&apos;ve earned on cosmetics and perks (items are defined in <code>src/lib/store-catalog.ts</code>). Spending never
        changes the scoreboards. A hidden item can&apos;t be bought, but members who own it keep it.
      </p>
      <Window title={`ITEMS (${catalog.length})`} bodyClassName="overflow-x-auto p-0">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-beige font-pixel text-[8px]">
            <tr>
              <th className="p-2">ITEM</th>
              <th className="p-2">TYPE</th>
              <th className="p-2">SOLD</th>
              <th className="p-2">PRICE AND VISIBILITY</th>
            </tr>
          </thead>
          <tbody className="divide-y-2 divide-ink/10 bg-surface">
            {catalog.map((i) => (
              <tr key={i.id} className={i.adminHidden ? "opacity-60" : ""}>
                <td className="p-2">
                  <span className="font-semibold">{i.name}</span>
                  <span className="block text-xs text-ink/70">{i.description}</span>
                  {i.event && (
                    <span className="block text-xs font-semibold text-acm-dark">
                      Limited: only sold during {eventLabel(i.event)}
                      {i.limited ? " (on sale now)" : ""}
                    </span>
                  )}
                </td>
                <td className="p-2 font-term text-base">{SLOT_LABELS[i.kind].toLowerCase()}</td>
                <td className="p-2 font-pixel text-[10px] text-title">{sales.get(i.id) ?? 0}</td>
                <td className="p-2">
                  <form action={saveStoreItem} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="item" value={i.id} />
                    <label className="sr-only" htmlFor={`price-${i.id}`}>
                      Price of {i.name}
                    </label>
                    <input id={`price-${i.id}`} name="price" type="number" min={0} max={100000} defaultValue={i.price} className="field w-24 !py-1.5" />
                    <span className="font-term text-base">GP</span>
                    <label className="flex items-center gap-1 text-xs">
                      <input type="checkbox" name="hidden" defaultChecked={i.adminHidden} className="h-4 w-4" /> hidden
                    </label>
                    <button className="chip">SAVE</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Window>

      <Window title="RECENT_PURCHASES">
        {recent.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; nothing bought yet.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {recent.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 py-1.5 text-sm">
                <time dateTime={p.at.toISOString()} className="w-32 shrink-0 font-term text-base text-ink/70">
                  {when.format(p.at)}
                </time>
                <span className="min-w-0 flex-1">
                  <strong>{p.handle ?? p.email}</strong> bought {storeItem(p.itemId)?.name ?? p.itemId} · {p.price} GP
                </span>
                <form action={refundPurchase}>
                  <input type="hidden" name="id" value={p.id} />
                  <ConfirmButton message={`Refund ${p.price} GP to ${p.handle ?? p.email} and take the item back?`}>REFUND</ConfirmButton>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Window>
    </div>
  );
}
