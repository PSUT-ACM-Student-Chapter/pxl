import { Avatar } from "@/components/Avatar";
import { TitleChip } from "@/components/Cosmetics";
import { Window } from "@/components/Window";
import { rankInk } from "@/lib/scoring";
import { ownedItems, storeCatalog, wallet } from "@/lib/store";
import { LOOK_FX } from "@/lib/look-fx";
import { eventLabel, SLOT_LABELS, type Slot } from "@/lib/store-catalog";
import { StoreButtons } from "./StoreButtons";

type Me = { id: string; cfHandle: string; cfRating: number | null; equipped: Partial<Record<Slot, string>> };

/** The GIT GUD store: spend GIT GUD points on cosmetics and perks. */
export async function StoreTab({ me }: { me: Me }) {
  const [w, owned, catalog] = await Promise.all([wallet(me.id), ownedItems(me.id), storeCatalog()]);
  // Holiday items on sale right now get their own window at the top.
  const limited = catalog.filter((i) => i.limited && !i.hidden);
  const event = limited[0]?.event?.find((h) => limited.every((i) => i.event?.includes(h)));
  const groups = [
    ...(limited.length ? [{ kind: "limited" as const, title: `${event ? `${LOOK_FX[event].icon} ${LOOK_FX[event].label.toUpperCase()}` : "HOLIDAY"} EXCLUSIVES · LIMITED TIME`, items: limited }] : []),
    ...(["frame", "skin", "effect", "title", "perk"] as const).map((kind) => ({
      kind,
      title: SLOT_LABELS[kind],
      items: catalog.filter((i) => i.kind === kind && !(i.limited && !i.hidden) && (!i.hidden || owned.has(i.id))),
    })),
  ];

  return (
    <div className="space-y-6">
      <div data-tour="store-wallet" className="flex flex-wrap items-center gap-x-6 gap-y-2 border-[3px] border-line bg-surface px-4 py-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
        <div>
          <p className="font-pixel text-[8px] tracking-widest text-ink/70">YOUR WALLET</p>
          <p className="font-pixel text-xl text-title">{w.balance} GP</p>
        </div>
        <p className="font-term text-lg text-ink/75">
          earned {w.earned} · spent {w.spent}
        </p>
        <p className="min-w-0 flex-1 text-sm text-ink/80">
          Spend the GIT GUD points you earn on looks and perks. <strong>Spending never lowers your scoreboard points.</strong> Nothing here helps you win.
        </p>
      </div>

      {groups.map((g) =>
        g.items.length ? (
          <Window key={g.kind} title={g.title}>
            {g.kind === "limited" && (
              <p className="mb-4 text-sm text-ink/80">Only sold during the holiday. Gone after that until next year, but whatever you buy is yours forever.</p>
            )}
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {g.items.map((item) => {
                const isOwned = owned.has(item.id);
                const slot = item.kind === "perk" ? null : item.kind;
                const on = slot ? me.equipped[slot] === item.id : false;
                return (
                  <li key={item.id} className={`flex flex-col gap-3 border-[3px] border-line bg-surface p-3 ${on ? "shadow-[3px_3px_0_0_var(--color-acm)]" : "shadow-[3px_3px_0_0_var(--color-shadow)]"}`}>
                    <div className="flex min-h-16 items-center gap-3">
                      <Preview item={item} me={me} />
                      <div className="min-w-0">
                        <p className="font-pixel text-[9px] leading-relaxed">{item.name}</p>
                        <p className="text-xs text-ink/75">{item.description}</p>
                        {item.event && g.kind !== "limited" && <p className="text-xs font-semibold text-acm-dark">Limited: {eventLabel(item.event)}</p>}
                      </div>
                    </div>
                    <div className="mt-auto flex items-end justify-between gap-2">
                      <StoreButtons item={item.id} name={item.name} price={item.price} slot={slot} owned={isOwned} on={on} short={isOwned ? 0 : Math.max(0, item.price - w.balance)} />
                      {!isOwned && <span className="font-pixel text-[10px] text-title">{item.price} GP</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Window>
        ) : null,
      )}
    </div>
  );
}

function Preview({ item, me }: { item: Awaited<ReturnType<typeof storeCatalog>>[number]; me: Me }) {
  if (item.kind === "frame") return <Avatar seed={me.cfHandle} size={48} equipped={{ frame: item.id, skin: me.equipped.skin }} />;
  if (item.kind === "skin") return <Avatar seed={me.cfHandle} size={48} equipped={{ skin: item.id }} />;
  if (item.kind === "effect")
    return (
      <span className={`w-20 shrink-0 truncate font-semibold ${item.className}`} style={{ color: rankInk(me.cfRating) }}>
        {me.cfHandle}
      </span>
    );
  if (item.kind === "title") return <TitleChip equipped={{ title: item.id }} className="shrink-0" />;
  return (
    <span aria-hidden className={`grid h-12 w-12 shrink-0 place-items-center border-2 border-line font-pixel text-[10px] ${item.perk === "discord-role" ? "bg-amber" : "bg-sky"}`}>
      {item.perk === "discord-role" ? "@" : "★+1"}
    </span>
  );
}
