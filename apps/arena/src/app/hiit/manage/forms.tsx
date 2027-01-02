"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui";
import { FormResult } from "@/components/Flash";
import { Markdown } from "@/components/Markdown";
import { NotificationComposerPreview } from "@/components/NotificationComposerPreview";
import { SubmitButton } from "@/components/SubmitButton";
import { useKeptForm } from "@/app/training/forms";
import type { HiitDay, HiitEdition } from "@/lib/hiit";
import { formatAmmanTimeInput, HIIT_STATUSES } from "@/lib/hiit-rules";
import type { AudienceReach } from "@/lib/notify-rules";
import { hintsText } from "@/lib/track-input";
import { createEdition, updateEdition, updateHiitDay, type HiitState } from "../actions";
import { AudienceFields, type AudiencePeople, type MemberKindOption } from "./AudienceFields";

export type DiscordChannelOption = { id: string; name: string };

const STATUS_OPTION_LABEL = {
  draft: "Draft (hidden from students)",
  active: "Active (live for its audience)",
  finished: "Finished (archived)",
} as const;

export function CreateEditionForm({
  defaultStart,
  defaultEnd,
  memberReach,
  discordInviteUrl,
  discordChannels = [],
  memberKinds = [],
}: {
  defaultStart: string;
  defaultEnd: string;
  memberReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
  discordChannels?: DiscordChannelOption[];
  memberKinds?: MemberKindOption[];
}) {
  const [state, action, pending] = useActionState<HiitState, FormData>(createEdition, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  const [notifyOn, setNotifyOn] = useState(false);

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor="hiit-name">Campaign name</label>
          <input id="hiit-name" name="name" required minLength={3} maxLength={80} placeholder="HIIT · Fall 2026" className="field mt-1" />
        </div>
        <div>
          <label className="label block" htmlFor="hiit-status">Visibility</label>
          <select id="hiit-status" name="status" defaultValue="draft" className="field mt-1">
            {HIIT_STATUSES.map((s) => (
              <option key={s} value={s}>{STATUS_OPTION_LABEL[s]}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label block" htmlFor="hiit-start">Start date (Amman)</label>
          <input id="hiit-start" name="startsOn" type="date" required defaultValue={defaultStart} className="field mt-1" />
        </div>
        <div>
          <label className="label block" htmlFor="hiit-end">End date (Amman)</label>
          <input id="hiit-end" name="endsOn" type="date" required defaultValue={defaultEnd} className="field mt-1" />
        </div>
        <div>
          <label className="label block" htmlFor="hiit-unlock">Daily unlock time (Amman)</label>
          <input id="hiit-unlock" name="unlockTime" type="time" required defaultValue="00:00" className="field mt-1" />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor="hiit-sub">Tagline</label>
          <input id="hiit-sub" name="subtitle" defaultValue="A question a day keeps the moon away" maxLength={120} className="field mt-1" />
        </div>
        <div>
          <label className="label block" htmlFor="hiit-discord">
            Discord drop channel <span className="font-normal normal-case text-ink/70">(optional; everyone in that channel sees the drops)</span>
          </label>
          {discordChannels.length > 0 ? (
            <select id="hiit-discord" name="discordChannelId" defaultValue="" className="field mt-1">
              <option value="">None (no auto-posts)</option>
              {discordChannels.map((c) => (
                <option key={c.id} value={c.id}>#{c.name}</option>
              ))}
            </select>
          ) : (
            <input id="hiit-discord" name="discordChannelId" placeholder="Discord channel ID (optional)" className="field mt-1 font-mono text-sm" />
          )}
        </div>
      </div>

      <div>
        <label className="label block" htmlFor="hiit-desc">Description <span className="font-normal normal-case text-ink/70">(optional)</span></label>
        <textarea id="hiit-desc" name="description" rows={2} maxLength={1500} placeholder="14 days of curated problems to build your daily habit…" className="field mt-1" />
      </div>

      <div className="border-t-2 border-line/15 pt-4">
        <AudienceFields idPrefix="hiit-new" memberKinds={memberKinds} />
      </div>

      <div className="space-y-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="dailyRecapEnabled" /> Include yesterday&apos;s solver recap &amp; editorial link in daily Discord drops
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="notifyMembers" checked={notifyOn} onChange={(e) => setNotifyOn(e.target.checked)} /> Notify members when created as Active
          <span className="text-ink/70">(only its audience)</span>
        </label>
      </div>

      {notifyOn && (
        <NotificationComposerPreview
          category="events"
          reach={memberReach}
          defaultTitle="New HIIT Campaign is live!"
          defaultBody="A new daily problem campaign just launched on PXL Arena. Solve Day 1 within 24 hours!"
          previewUrl="/hiit"
          discordInviteUrl={discordInviteUrl}
        />
      )}

      <SubmitButton pending={pending}>+ CREATE CAMPAIGN</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** Co-Lead settings editor for an existing HIIT edition. */
export function EditionSettingsForm({
  edition,
  discordChannels = [],
  memberKinds = [],
  audiencePeople,
}: {
  edition: HiitEdition;
  discordChannels?: DiscordChannelOption[];
  memberKinds?: MemberKindOption[];
  audiencePeople?: AudiencePeople;
}) {
  const [state, action, pending] = useActionState<HiitState, FormData>(updateEdition, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-4">
      <input type="hidden" name="editionId" value={edition.id} />

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor={`es-name-${edition.id}`}>Campaign name</label>
          <input id={`es-name-${edition.id}`} name="name" required minLength={3} maxLength={80} defaultValue={edition.name} className="field mt-1 w-full" />
        </div>
        <div>
          <label className="label block" htmlFor={`es-sub-${edition.id}`}>Tagline</label>
          <input id={`es-sub-${edition.id}`} name="subtitle" maxLength={120} defaultValue={edition.subtitle} className="field mt-1 w-full" />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label block" htmlFor={`es-start-${edition.id}`}>Start date (Amman)</label>
          <input id={`es-start-${edition.id}`} name="startsOn" type="date" required defaultValue={edition.startsOn} className="field mt-1 w-full" />
        </div>
        <div>
          <label className="label block" htmlFor={`es-end-${edition.id}`}>End date (Amman)</label>
          <input id={`es-end-${edition.id}`} name="endsOn" type="date" required defaultValue={edition.endsOn} className="field mt-1 w-full" />
        </div>
        <div>
          <label className="label block" htmlFor={`es-unlock-${edition.id}`}>Daily unlock time (Amman)</label>
          <input id={`es-unlock-${edition.id}`} name="unlockTime" type="time" required defaultValue={edition.unlockTime || "00:00"} className="field mt-1 w-full" />
        </div>
      </div>
      <p className="text-xs text-ink/70">
        Each day unlocks at this Amman time and stays on-time for 24 hours (until the next day unlocks, when the editorial opens).
      </p>

      <div>
        <label className="label block" htmlFor={`es-discord-${edition.id}`}>
          Discord auto-post channel <span className="font-normal normal-case text-ink/70">(launch &amp; daily drops; everyone in that channel sees them)</span>
        </label>
        {discordChannels.length > 0 ? (
          <select id={`es-discord-${edition.id}`} name="discordChannelId" defaultValue={edition.discordChannelId ?? ""} className="field mt-1 w-full">
            <option value="">None (disabled)</option>
            {discordChannels.map((c) => (
              <option key={c.id} value={c.id}>#{c.name}</option>
            ))}
          </select>
        ) : (
          <input
            id={`es-discord-${edition.id}`}
            name="discordChannelId"
            defaultValue={edition.discordChannelId ?? ""}
            placeholder="Discord channel snowflake ID (optional)"
            className="field mt-1 w-full font-mono text-sm"
          />
        )}
      </div>

      <div>
        <label className="label block" htmlFor={`es-desc-${edition.id}`}>Description <span className="font-normal normal-case text-ink/70">(optional)</span></label>
        <textarea id={`es-desc-${edition.id}`} name="description" rows={3} maxLength={1500} defaultValue={edition.description ?? ""} className="field mt-1 w-full" />
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="dailyRecapEnabled" defaultChecked={edition.dailyRecapEnabled} /> Include yesterday&apos;s solver recap &amp; editorial link in daily Discord drops
      </label>

      <div className="border-t-2 border-line/15 pt-4">
        <AudienceFields
          idPrefix={`es-${edition.id}`}
          audience={edition.audience}
          placement={edition.placement}
          handles={audiencePeople?.handles}
          keepIds={audiencePeople?.keepIds}
          memberKinds={memberKinds}
        />
      </div>

      <SubmitButton pending={pending}>✓ SAVE EDITION SETTINGS</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** Spacious HIIT day editor with comfortable rows, per-day unlock override, manual-check toggle, and Write/Split/Preview Markdown editorial editor. */
export function EditDayForm({ day, editionUnlockTime, onClose }: { day: HiitDay; editionUnlockTime: string; onClose?: () => void }) {
  const [state, action, pending] = useActionState<HiitState, FormData>(updateHiitDay, undefined);
  const [editorial, setEditorial] = useState(day.editorial ?? "");
  const [previewMode, setPreviewMode] = useState<"write" | "split" | "preview">("split");
  const { ref, onSubmit } = useKeptForm(action, state, true);
  const isGymOrGroup = Boolean(day.groupCode || (day.contestId && day.contestId >= 100_000));

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-5">
      <input type="hidden" name="dayId" value={day.id} />

      <div className="grid gap-4 sm:grid-cols-[1fr_11rem_10rem]">
        <div className="min-w-0">
          <label className="label block" htmlFor={`dt-${day.id}`}>Question title</label>
          <input id={`dt-${day.id}`} name="title" required defaultValue={day.title} className="field mt-1 w-full" />
        </div>
        <div className="min-w-0">
          <label className="label block" htmlFor={`dd-${day.id}`}>Release date (Amman)</label>
          <input id={`dd-${day.id}`} name="day" type="date" required defaultValue={day.day} className="field mt-1 w-full" />
        </div>
        <div className="min-w-0">
          <label className="label block" htmlFor={`du-${day.id}`}>
            Time override <span className="font-normal normal-case text-ink/70">({editionUnlockTime})</span>
          </label>
          <input
            id={`du-${day.id}`}
            name="unlockTimeOverride"
            type="time"
            defaultValue={formatAmmanTimeInput(day.unlockAtOverride)}
            className="field mt-1 w-full"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0">
          <label className="label block" htmlFor={`dtp-${day.id}`}>
            Topic <span className="font-normal normal-case text-ink/70">(optional)</span>
          </label>
          <input id={`dtp-${day.id}`} name="topic" defaultValue={day.topic ?? ""} placeholder="greedy, binary search, dp…" className="field mt-1 w-full" />
        </div>
        <div className="min-w-0">
          <label className="label block" htmlFor={`dr-${day.id}`}>
            Rating <span className="font-normal normal-case text-ink/70">(shared coach estimate for Gym/Group)</span>
          </label>
          <input id={`dr-${day.id}`} name="rating" type="number" min={500} max={4000} step={100} defaultValue={day.rating ?? ""} placeholder="1200" className="field mt-1 w-full" />
        </div>
      </div>

      <div>
        <label className="label block" htmlFor={`dn-${day.id}`}>
          Teaser note <span className="font-normal normal-case text-ink/70">(optional, shown to students on the problem card)</span>
        </label>
        <input id={`dn-${day.id}`} name="note" defaultValue={day.note ?? ""} placeholder="A classic warm-up to kick off the week" className="field mt-1 w-full" />
      </div>

      {day.problemKey && !day.groupCode && (
        <label className="flex items-center gap-2 text-xs text-ink/85">
          <input type="checkbox" name="allowManualCheck" defaultChecked={day.allowManualCheck} className="shrink-0" />
          Allow manual solved checkmark {isGymOrGroup ? "(helpful for 3rd-party private Gyms without club API access)" : "(override CF-only check)"}
        </label>
      )}

      <div>
        <label className="label block" htmlFor={`dh-${day.id}`}>
          Progressive hints <span className="font-normal normal-case text-ink/70">(separate each hint with --- or a blank line)</span>
        </label>
        <textarea
          id={`dh-${day.id}`}
          name="hints"
          rows={4}
          defaultValue={hintsText(day.hints)}
          placeholder={"Hint 1: try sorting first.\n---\nHint 2: use two pointers."}
          className="field mt-1 font-mono text-sm"
        />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="label block" htmlFor={`de-${day.id}`}>
            Next-day editorial <span className="font-normal normal-case text-ink/70">(Markdown · unlocks 24h after release)</span>
          </label>
          <div className="inline-flex border-2 border-line bg-surface">
            {(["write", "split", "preview"] as const).map((mode, idx) => (
              <button
                key={mode}
                type="button"
                aria-pressed={previewMode === mode}
                onClick={() => setPreviewMode(mode)}
                className={`cursor-pointer px-2.5 py-0.5 font-pixel text-[8px] uppercase focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber ${idx > 0 ? "border-l-2 border-line" : ""} ${
                  previewMode === mode ? "bg-acm text-white" : "hover:bg-subtle"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className={previewMode === "split" ? "grid gap-3 lg:grid-cols-2" : ""}>
          <textarea
            id={`de-${day.id}`}
            name="editorial"
            rows={7}
            value={editorial}
            onChange={(e) => setEditorial(e.target.value)}
            placeholder={"## Idea\nExplain the key observation and complexity…\n\n```cpp\n// Clean solution\n```"}
            className={`field font-mono text-sm ${previewMode === "preview" ? "hidden" : ""}`}
          />
          {previewMode !== "write" && (
            <div className="min-h-[10rem] border-2 border-line bg-panel p-3">
              <p className="mb-2 font-pixel text-[8px] text-ink/65">LIVE PREVIEW</p>
              {editorial.trim() ? <Markdown text={editorial} /> : <p className="font-term text-lg text-ink/65">&gt; write Markdown on the left to preview the editorial…</p>}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 border-t-2 border-line/15 pt-4">
        <SubmitButton pending={pending}>✓ SAVE QUESTION</SubmitButton>
        {onClose && (
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            ← Back to Schedule
          </Button>
        )}
      </div>
      <FormResult state={state} />
    </form>
  );
}
