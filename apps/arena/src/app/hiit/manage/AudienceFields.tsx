"use client";

import { useMemo, useState } from "react";
import { Inset } from "@/components/ui";
import {
  describeHiitAudience,
  hasHiitAudienceCriteria,
  HIIT_RATING_MAX,
  isOpenHiitAudience,
  normalizeHiitAudience,
  type HiitAudience,
  type HiitPlacement,
  type HiitRatingSource,
} from "@/lib/hiit-audience";

export type MemberKindOption = { slug: string; label: string };
/** Hand-picked people: their handles, plus ids of picked members with no linked handle (kept as-is on save). */
export type AudiencePeople = { handles: string[]; keepIds: string[] };

const PLACEMENTS: Array<{ value: HiitPlacement; icon: string; title: string; hint: string }> = [
  { value: "featured", icon: "⭐", title: "Home & HIIT page", hint: "Shown on Home and the HIIT page." },
  { value: "listed", icon: "📋", title: "HIIT page only", hint: "Only on the HIIT page, not on Home." },
  { value: "unlisted", icon: "🔗", title: "Link only", hint: "Hidden from lists. Only people with the link find it." },
];

const choiceCls =
  "flex cursor-pointer items-start gap-2.5 rounded-[2px] border-2 border-line bg-surface px-3 py-2.5 hover:bg-subtle has-[:checked]:border-acm has-[:checked]:bg-acm/10 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-amber";

/**
 * "Who can see it" + "Where it shows" settings for a HIIT edition (#823).
 * Plain radios & inputs (no JS needed to submit); the live summary line previews the rule in plain English.
 */
export function AudienceFields({
  idPrefix,
  audience = {},
  placement = "featured",
  handles = [],
  keepIds = [],
  memberKinds,
}: {
  idPrefix: string;
  audience?: HiitAudience;
  placement?: HiitPlacement;
  handles?: string[];
  keepIds?: string[];
  memberKinds: MemberKindOption[];
}) {
  const [some, setSome] = useState(!isOpenHiitAudience(audience));
  const [minRating, setMinRating] = useState(audience.minRating?.toString() ?? "");
  const [maxRating, setMaxRating] = useState(audience.maxRating?.toString() ?? "");
  const [ratingSource, setRatingSource] = useState<HiitRatingSource>(audience.ratingSource ?? "cf");
  const [batches, setBatches] = useState(audience.batches?.join(", ") ?? "");
  const [kinds, setKinds] = useState<string[]>(audience.memberKinds ?? []);
  const [people, setPeople] = useState(handles.join(", "));
  const [showLocked, setShowLocked] = useState(audience.showLocked ?? false);

  const kindLabels = useMemo(() => new Map(memberKinds.map((k) => [k.slug, k.label])), [memberKinds]);
  const peopleCount = people.split(/[\s,;]+/).filter(Boolean).length + keepIds.length;
  // Preview only: handles are counted here and resolved to accounts on save.
  const rules = normalizeHiitAudience({ minRating, maxRating, ratingSource, batches: batches.split(/[\s,]+/).filter(Boolean), memberKinds: kinds });
  const summary = hasHiitAudienceCriteria(rules) || peopleCount > 0 ? describeHiitAudience(rules, kindLabels, peopleCount) : null;

  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="label">Who can see it</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={choiceCls}>
            <input type="radio" name="audienceMode" value="everyone" checked={!some} onChange={() => setSome(false)} className="mt-1 shrink-0" />
            <span>
              <span className="block font-semibold">Everyone</span>
              <span className="block text-xs text-ink/70">Any member can join.</span>
            </span>
          </label>
          <label className={choiceCls}>
            <input type="radio" name="audienceMode" value="some" checked={some} onChange={() => setSome(true)} className="mt-1 shrink-0" />
            <span>
              <span className="block font-semibold">Only some members</span>
              <span className="block text-xs text-ink/70">By rating, batch, member type, or by name.</span>
            </span>
          </label>
        </div>

        {some && (
          <Inset className="space-y-4">
            <fieldset>
              <legend className="label">Rating</legend>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <input
                  aria-label="Lowest rating"
                  name="minRating"
                  type="number"
                  min={1}
                  max={HIIT_RATING_MAX}
                  step={1}
                  inputMode="numeric"
                  placeholder="Any"
                  value={minRating}
                  onChange={(e) => setMinRating(e.target.value)}
                  className="field w-24"
                />
                <span className="text-sm text-ink/70">to</span>
                <input
                  aria-label="Highest rating"
                  name="maxRating"
                  type="number"
                  min={1}
                  max={HIIT_RATING_MAX}
                  step={1}
                  inputMode="numeric"
                  placeholder="Any"
                  value={maxRating}
                  onChange={(e) => setMaxRating(e.target.value)}
                  className="field w-24"
                />
                <select
                  aria-label="Which rating"
                  name="ratingSource"
                  value={ratingSource}
                  onChange={(e) => setRatingSource(e.target.value as HiitRatingSource)}
                  className="field w-full sm:w-auto"
                >
                  <option value="cf">Codeforces rating</option>
                  <option value="pxl">PXL rating</option>
                  <option value="either">Either rating</option>
                </select>
              </div>
              <p className="mt-1 text-xs text-ink/70">Uses their current rating. Leave a box empty for no limit. Unrated members only qualify when there is no lowest rating.</p>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label block" htmlFor={`${idPrefix}-batches`}>
                  Batches <span className="font-normal normal-case text-ink/70">(optional)</span>
                </label>
                <input
                  id={`${idPrefix}-batches`}
                  name="batches"
                  placeholder="2023, 2024"
                  value={batches}
                  onChange={(e) => setBatches(e.target.value)}
                  className="field mt-1 w-full"
                />
              </div>
              {memberKinds.length > 0 && (
                <fieldset>
                  <legend className="label">
                    Member type <span className="font-normal normal-case text-ink/70">(optional)</span>
                  </legend>
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5">
                    {memberKinds.map((k) => (
                      <label key={k.slug} className="flex min-h-8 items-center gap-1.5 text-sm pointer-coarse:min-h-11">
                        <input
                          type="checkbox"
                          name="memberKinds"
                          value={k.slug}
                          checked={kinds.includes(k.slug)}
                          onChange={(e) => setKinds((prev) => (e.target.checked ? [...prev, k.slug] : prev.filter((s) => s !== k.slug)))}
                          className="shrink-0"
                        />
                        {k.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>

            <div>
              <label className="label block" htmlFor={`${idPrefix}-people`}>
                Specific people <span className="font-normal normal-case text-ink/70">(optional, they can join even if they don&rsquo;t match the rules above)</span>
              </label>
              <textarea
                id={`${idPrefix}-people`}
                name="people"
                rows={2}
                placeholder="tourist, jiangly"
                value={people}
                onChange={(e) => setPeople(e.target.value)}
                className="field mt-1 w-full font-mono text-sm"
              />
              <p className="mt-1 text-xs text-ink/70">Codeforces handles, separated by commas or new lines.</p>
              {keepIds.length > 0 && (
                <p className="mt-1 text-xs text-ink/70">
                  Plus {keepIds.length} picked {keepIds.length === 1 ? "member" : "members"} with no linked handle, kept on the list.
                </p>
              )}
              {keepIds.map((id) => (
                <input key={id} type="hidden" name="keepUserIds" value={id} />
              ))}
            </div>

            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="showLocked" checked={showLocked} onChange={(e) => setShowLocked(e.target.checked)} className="mt-1 shrink-0" />
              <span>
                Show a locked preview to everyone else
                <span className="block text-xs text-ink/70">They see its name with a 🔒 on the HIIT page. Otherwise it stays hidden from them.</span>
              </span>
            </label>

            <p className="border-t-2 border-line/15 pt-3 text-sm" aria-live="polite">
              <span className="text-ink/70">Who can join: </span>
              <strong>{summary ?? "Add a rule or a person above"}</strong>
            </p>
          </Inset>
        )}
        <p className="text-xs text-ink/70">Editors, HIIT managers, and members who already joined always keep access.</p>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="label">Where it shows</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {PLACEMENTS.map((p) => (
            <label key={p.value} className={choiceCls}>
              <input type="radio" name="placement" value={p.value} defaultChecked={placement === p.value} className="mt-1 shrink-0" />
              <span>
                <span className="block font-semibold">
                  <span aria-hidden>{p.icon}</span> {p.title}
                </span>
                <span className="block text-xs text-ink/70">{p.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
