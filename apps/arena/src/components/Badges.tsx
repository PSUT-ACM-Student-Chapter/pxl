import { CATEGORIES, FAMILIES, type Family, ROMAN, tierColor, tierName } from "@/lib/badge-catalog";

// The badge cabinet on a profile: one card per family, grouped by category.

/** Badges a member can pin to the top of their profile. */
export const SHOWCASE_MAX = 3;

type Club = { slug: string; name: string; icon: string; description: string };
export type BadgeData = {
  values: Record<string, number>;
  details: Record<string, string>;
  earned: Set<string>;
  holders: Map<string, number>;
  members: number;
  clubs: Club[];
  showcase: string[];
};

export function highestTier(f: Family, earned: Set<string>) {
  let top = -1;
  f.tiers.forEach((_, i) => {
    if (earned.has(`${f.id}:${i}`)) top = i;
  });
  return top;
}

function rarityText(holders: number | undefined, members: number) {
  if (!holders || !members) return null;
  const pct = (holders / members) * 100;
  return pct < 1 ? "<1% of PSUT" : `${Math.round(pct)}% of PSUT`;
}

function PinButton({ badge, pinned, action }: { badge: string; pinned: boolean; action: (f: FormData) => Promise<void> }) {
  return (
    <form action={action} className="absolute top-1 right-1">
      <input type="hidden" name="badge" value={badge} />
      <button
        className={`px-1 font-term text-lg leading-none ${pinned ? "text-amber [text-shadow:1px_1px_0_var(--color-ink)]" : "text-ink/60 hover:text-ink"}`}
        aria-label={pinned ? "Unpin from showcase" : "Pin to showcase"}
        title={pinned ? "Unpin from showcase" : `Pin to showcase (max ${SHOWCASE_MAX})`}
      >
        {pinned ? "★" : "☆"}
      </button>
    </form>
  );
}

/** What a secret badge says on someone else's profile: earning it never tells others how. */
const SECRET_TEXT = "A secret badge. Find it yourself!";

function FamilyCard({ f, d, pin, own }: { f: Family; d: BadgeData; pin?: (f: FormData) => Promise<void>; own: boolean }) {
  const top = highestTier(f, d.earned);
  // Secret badges explain themselves only on their owner's own profile.
  const secret = Boolean(f.hidden) && !own;
  const value = d.values[f.id] ?? 0;
  const next = f.tiers[top + 1];
  if (f.hidden && top < 0) {
    return (
      <li className="flex flex-col items-center gap-1 border-[3px] border-dashed border-ink/40 px-2 py-3 text-center opacity-60">
        <span className="grid h-11 w-11 place-items-center border-2 border-line bg-console font-pixel text-sm text-phosphor" aria-hidden>?</span>
        <span className="font-pixel text-[8px]">SECRET</span>
        <span className="text-xs text-ink/70">Keep playing to find it.</span>
      </li>
    );
  }
  const earnedId = top >= 0 ? `${f.id}:${top}` : null;
  const label = top >= 0 ? tierName(f, top) : "";
  const prevTarget = top >= 0 ? f.tiers[top].target : 0;
  const pct = next ? Math.max(0, Math.min(100, ((value - (f.id === "level-up" ? prevTarget : 0)) / (next.target - (f.id === "level-up" ? prevTarget : 0))) * 100)) : 100;
  const rare = earnedId ? rarityText(d.holders.get(earnedId), d.members) : null;
  return (
    <li
      className={`relative flex flex-col items-center gap-1 border-[3px] px-2 pt-3 pb-2 text-center ${top >= 0 ? "border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]" : "border-dashed border-ink/40"}`}
    >
      {pin && earnedId && <PinButton badge={earnedId} pinned={d.showcase.includes(earnedId)} action={pin} />}
      <span
        className={`grid h-11 w-11 place-items-center border-2 border-line font-pixel text-sm ${top >= 0 ? tierColor(top, f.tiers.length) : "bg-beige/40 text-ink/40"}`}
        aria-hidden
      >
        {f.icon}
      </span>
      <span className="font-pixel text-[8px] leading-relaxed">
        {f.name}
        {label && <span className="block text-acm-dark">{label}</span>}
      </span>
      {f.tiers.length > 1 && (
        <span className="flex gap-0.5" aria-label={`Tier ${top + 1} of ${f.tiers.length}`}>
          {f.tiers.map((_, i) => (
            <span key={i} className={`h-1.5 w-3 border border-line ${i <= top ? tierColor(i, f.tiers.length).split(" ")[0] : "bg-surface"}`} />
          ))}
        </span>
      )}
      <span className="text-xs text-ink/70">
        <span className="sr-only">{top >= 0 ? `Earned ${label}. ` : "Locked. "}</span>
        {secret ? SECRET_TEXT : next ? next.desc : f.tiers[f.tiers.length - 1].desc}
      </span>
      {!secret && d.details[f.id] && top >= 0 && <span className="text-xs font-semibold text-grape">{d.details[f.id]}</span>}
      {next && !secret && (
        <span className="mt-auto w-full">
          <span className="block h-2 border border-line bg-surface" role="progressbar" aria-valuemin={0} aria-valuemax={next.target} aria-valuenow={Math.min(value, next.target)} aria-label={`${f.name} progress`}>
            <span className="block h-full bg-acm" style={{ width: `${pct}%` }} />
          </span>
          <span className="font-term text-sm text-ink/75" style={{ fontVariantNumeric: "tabular-nums" }}>
            {Math.min(value, next.target)}/{next.target}
          </span>
        </span>
      )}
      {!next && <span className="mt-auto font-pixel text-[8px] text-acm-dark">MAXED</span>}
      {rare && <span className="text-[10px] text-ink/70">{rare}</span>}
    </li>
  );
}

/** "Next up": the locked tier you're closest to. */
export function nextUp(d: BadgeData) {
  let best: { f: Family; tier: number; ratio: number } | null = null;
  for (const f of FAMILIES) {
    if (f.hidden) continue;
    const top = highestTier(f, d.earned);
    const next = f.tiers[top + 1];
    if (!next) continue;
    const ratio = (d.values[f.id] ?? 0) / next.target;
    if (ratio < 1 && (!best || ratio > best.ratio)) best = { f, tier: top + 1, ratio };
  }
  return best;
}

/** `own`: the viewer's own profile, the only place secret badges say how they're earned. */
export function Badges({ d, pin, own = false }: { d: BadgeData; pin?: (f: FormData) => Promise<void>; own?: boolean }) {
  const clubEarned = d.clubs.filter((c) => d.earned.has(`club:${c.slug}`));
  const up = nextUp(d);
  return (
    <div className="space-y-3">
      {up && (
        <p className="font-term text-xl">
          &gt; next up: <strong>{up.f.name} {up.f.tiers.length > 1 ? (up.f.tiers[up.tier].label ?? ROMAN[up.tier]) : ""}</strong>
          {" "}({Math.min(d.values[up.f.id] ?? 0, up.f.tiers[up.tier].target)}/{up.f.tiers[up.tier].target}) — {up.f.tiers[up.tier].desc.toLowerCase()}
        </p>
      )}
      {CATEGORIES.map((c) => {
        const fams = FAMILIES.filter((f) => f.category === c.id && (!f.retired || highestTier(f, d.earned) >= 0));
        const earnedHere = fams.filter((f) => highestTier(f, d.earned) >= 0).length + (c.id === "club" ? clubEarned.length : 0);
        const total = fams.length + (c.id === "club" ? clubEarned.length : 0);
        const earnedIcons = [
          ...(c.id === "club" ? clubEarned.map((cb) => ({ key: cb.slug, icon: cb.icon, cls: "bg-grape text-white" })) : []),
          ...fams
            .map((f) => ({ f, top: highestTier(f, d.earned) }))
            .filter((x) => x.top >= 0)
            .map((x) => ({ key: x.f.id, icon: x.f.icon, cls: tierColor(x.top, x.f.tiers.length) })),
        ];
        return (
          <details key={c.id} open={c.id === "growth"} className="group border-t-2 border-ink/15 pt-3">
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 [&::-webkit-details-marker]:hidden">
              <span className="font-term text-lg text-acm-dark group-open:rotate-90" aria-hidden>▶</span>
              <span className="font-pixel text-[10px] text-title">{c.name.toUpperCase()}</span>
              <span className="font-term text-lg text-ink/75">
                {earnedHere}/{total} · {c.blurb}
              </span>
              <span className="flex flex-wrap gap-1 group-open:hidden" aria-hidden>
                {earnedIcons.slice(0, 14).map((e) => (
                  <span key={e.key} className={`grid h-5 w-5 place-items-center border border-line font-pixel text-[8px] ${e.cls}`}>{e.icon}</span>
                ))}
              </span>
            </summary>
            <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {c.id === "club" &&
                clubEarned.map((cb) => {
                  const id = `club:${cb.slug}`;
                  const rare = rarityText(d.holders.get(id), d.members);
                  return (
                    <li key={id} className="relative flex flex-col items-center gap-1 border-[3px] border-line bg-surface px-2 pt-3 pb-2 text-center shadow-[3px_3px_0_0_var(--color-shadow)]">
                      {pin && <PinButton badge={id} pinned={d.showcase.includes(id)} action={pin} />}
                      <span className="grid h-11 w-11 place-items-center border-2 border-line bg-grape font-pixel text-sm text-white" aria-hidden>{cb.icon}</span>
                      <span className="font-pixel text-[8px] leading-relaxed">{cb.name}</span>
                      <span className="text-xs text-ink/70">{cb.description}</span>
                      {rare && <span className="text-[10px] text-ink/70">{rare}</span>}
                    </li>
                  );
                })}
              {fams.map((f) => (
                <FamilyCard key={f.id} f={f} d={d} pin={pin} own={own} />
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}

/** The 3 pinned badges, big, for the profile header. */
export function Showcase({ d, own = false }: { d: BadgeData; own?: boolean }) {
  if (!d.showcase.length) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Pinned badges">
      {d.showcase.map((id) => {
        if (id.startsWith("club:")) {
          const cb = d.clubs.find((c) => `club:${c.slug}` === id);
          if (!cb) return null;
          return (
            <li key={id} className="flex items-center gap-2 border-2 border-line bg-surface px-2 py-1" title={cb.description}>
              <span className="grid h-7 w-7 place-items-center border-2 border-line bg-grape font-pixel text-[10px] text-white" aria-hidden>{cb.icon}</span>
              <span className="font-pixel text-[8px]">{cb.name}</span>
            </li>
          );
        }
        const [fid, t] = id.split(":");
        const f = FAMILIES.find((x) => x.id === fid);
        if (!f) return null;
        const tier = Number(t);
        return (
          <li key={id} className="flex items-center gap-2 border-2 border-line bg-surface px-2 py-1" title={f.hidden && !own ? SECRET_TEXT : f.tiers[tier]?.desc}>
            <span className={`grid h-7 w-7 place-items-center border-2 border-line font-pixel text-[10px] ${tierColor(tier, f.tiers.length)}`} aria-hidden>{f.icon}</span>
            <span className="font-pixel text-[8px]">
              {f.name} {tierName(f, tier)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
