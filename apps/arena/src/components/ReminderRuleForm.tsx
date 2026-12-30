"use client";

import { startTransition, useActionState, useState } from "react";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { ToggleCard } from "@/components/ToggleCard";
import { REMINDER_KINDS, type ReminderKind } from "@/lib/reminder-messages";
import { type ReminderFormState, saveReminderRuleAction } from "@/app/notifications/actions";

export function ReminderRuleForm({
  kind,
  scopeId,
  initial,
  title,
}: {
  kind: ReminderKind;
  scopeId: string;
  initial?: { enabled: boolean; threshold: number; cooldownHours: number; customNote: string | null } | null;
  title?: string;
}) {
  const meta = REMINDER_KINDS[kind];
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const [state, action, pending] = useActionState<ReminderFormState, FormData>(saveReminderRuleAction, undefined);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(() => action(form));
  };

  return (
    <form onSubmit={onSubmit} className="space-y-3 border-2 border-line bg-surface p-3">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="scopeId" value={scopeId} />
      <ToggleCard
        name="enabled"
        label={title ?? meta.label}
        hint={meta.hint}
        checked={enabled}
        onChange={setEnabled}
      />

      <div className={`flex flex-wrap items-end gap-3 transition-opacity ${enabled ? "" : "opacity-65"}`}>
        <label className="block">
          <span className="label text-xs">{meta.thresholdLabel}</span>
          <input
            name="threshold"
            type="number"
            min={kind === "hiit_streak_risk" ? 0 : 1}
            max={kind === "form_deadline_nudge" ? 168 : 90}
            required
            defaultValue={initial?.threshold ?? meta.defaultThreshold}
            className="field mt-1 w-24"
          />
        </label>
        <label className="block">
          <span className="label text-xs">Min cooldown (hours)</span>
          <input
            name="cooldownHours"
            type="number"
            min={6}
            max={336}
            required
            defaultValue={initial?.cooldownHours ?? meta.defaultCooldownHours}
            className="field mt-1 w-28"
          />
        </label>
        <label className="block min-w-48 flex-1">
          <span className="label text-xs">Optional personal note appended to message</span>
          <input
            name="customNote"
            maxLength={300}
            defaultValue={initial?.customNote ?? ""}
            placeholder="e.g. Ping me on Discord if you get stuck!"
            className="field mt-1"
          />
        </label>
        <SubmitButton pending={pending}>SAVE</SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}
