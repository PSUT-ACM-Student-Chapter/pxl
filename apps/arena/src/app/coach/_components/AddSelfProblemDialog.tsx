"use client";

import { useActionState, useEffect, useState } from "react";
import { FormResult } from "@/components/Flash";
import { Button } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { assignAction, assignListAction, type CoachState } from "../actions";

function SingleProblemForm({
  pairId,
  blocks,
  topics,
  defaultBlockId,
  defaultTopicId,
  canOrganize,
  onSuccess,
  onCancel,
}: {
  pairId: string;
  blocks: { id: string; name: string }[];
  topics: { id: string; title: string }[];
  defaultBlockId: string | null;
  defaultTopicId: string | null;
  canOrganize: boolean;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(assignAction, undefined);

  useEffect(() => {
    if (state && "ok" in state && state.ok) {
      const t = setTimeout(onSuccess, 0);
      return () => clearTimeout(t);
    }
  }, [state, onSuccess]);

  return (
    <form action={action} className="space-y-3.5">
      <input type="hidden" name="pair" value={pairId} />
      <FormResult state={state} />
      <label className="block">
        <span className="label block">Codeforces ID or link *</span>
        <input
          name="problem"
          required
          maxLength={300}
          placeholder="e.g. 1950E, https://codeforces.com/..., or any https:// link"
          className="field mt-1 text-sm"
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label block">Custom name (optional)</span>
          <input name="name" maxLength={200} dir="auto" placeholder="Auto-filled for CF problems" className="field mt-1 text-sm" />
        </label>
        <label className="block">
          <span className="label block">Due date (optional)</span>
          <input name="due" type="datetime-local" className="field mt-1 text-sm" />
        </label>
      </div>
      <label className="block">
        <span className="label block">Note (optional)</span>
        <input name="note" maxLength={300} dir="auto" placeholder="Hint, goal, or focus for this problem" className="field mt-1 text-sm" />
      </label>
      {canOrganize && (blocks.length > 0 || topics.length > 0) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {blocks.length > 0 && (
            <label className="block">
              <span className="label block">Training block</span>
              <select name="block" defaultValue={defaultBlockId ?? ""} className="field mt-1 text-sm">
                <option value="">No block</option>
                {blocks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {topics.length > 0 && (
            <label className="block">
              <span className="label block">Topic</span>
              <select name="topic" defaultValue={defaultTopicId ?? ""} className="field mt-1 text-sm">
                <option value="">General / no topic</option>
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Adding…" : "Add problem"}
        </Button>
      </div>
    </form>
  );
}

function PasteListForm({
  pairId,
  blocks,
  topics,
  defaultBlockId,
  defaultTopicId,
  canOrganize,
  onSuccess,
  onCancel,
}: {
  pairId: string;
  blocks: { id: string; name: string }[];
  topics: { id: string; title: string }[];
  defaultBlockId: string | null;
  defaultTopicId: string | null;
  canOrganize: boolean;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(assignListAction, undefined);

  useEffect(() => {
    if (state && "ok" in state && state.ok) {
      const t = setTimeout(onSuccess, 0);
      return () => clearTimeout(t);
    }
  }, [state, onSuccess]);

  return (
    <form action={action} className="space-y-3.5">
      <input type="hidden" name="pair" value={pairId} />
      <FormResult state={state} />
      <label className="block">
        <span className="label block">Problems or links (one per line, up to 30) *</span>
        <textarea
          name="list"
          required
          rows={5}
          placeholder={"1950A\n1950B\nhttps://codeforces.com/problemset/problem/1950/C"}
          className="field mt-1 font-mono text-sm"
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label block">Due date (optional)</span>
          <input name="due" type="datetime-local" className="field mt-1 text-sm" />
        </label>
        <label className="block">
          <span className="label block">Note for all (optional)</span>
          <input name="note" maxLength={300} dir="auto" placeholder="e.g. DP warmups" className="field mt-1 text-sm" />
        </label>
      </div>
      {canOrganize && (blocks.length > 0 || topics.length > 0) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {blocks.length > 0 && (
            <label className="block">
              <span className="label block">Training block</span>
              <select name="block" defaultValue={defaultBlockId ?? ""} className="field mt-1 text-sm">
                <option value="">No block</option>
                {blocks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {topics.length > 0 && (
            <label className="block">
              <span className="label block">Topic</span>
              <select name="topic" defaultValue={defaultTopicId ?? ""} className="field mt-1 text-sm">
                <option value="">General / no topic</option>
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Adding list…" : "Add list"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Clean Dialog for adding practice problems/links (or pasting a list)
 * on `/coach/[handle]` without cluttering the PLAN screen with inline forms.
 * - `canOrganize`: true for coaches AND self-coaches (shows Block & Topic pickers).
 * - `isSelfAddon`: true only when a paired trainee adds a personal `Self` item alongside their coach's plan.
 */
export function AddProblemDialog({
  pairId,
  blocks = [],
  topics = [],
  defaultBlockId = null,
  defaultTopicId = null,
  triggerLabel = "+ Add problem",
  triggerVariant = "primary",
  canOrganize = true,
  isSelfAddon = false,
}: {
  pairId: string;
  blocks?: { id: string; name: string }[];
  topics?: { id: string; title: string }[];
  defaultBlockId?: string | null;
  defaultTopicId?: string | null;
  triggerLabel?: string;
  triggerVariant?: "primary" | "secondary";
  canOrganize?: boolean;
  isSelfAddon?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"single" | "list">("single");
  const close = () => setOpen(false);

  return (
    <>
      <Button
        type="button"
        variant={triggerVariant}
        size="sm"
        onClick={() => {
          setMode("single");
          setOpen(true);
        }}
      >
        {triggerLabel}
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title={isSelfAddon ? "Add Self Practice Problem" : "Add Practice Problem"}
        description={
          isSelfAddon
            ? "Added as a Self item — your coach can see it, and it never triggers coach overdue alerts."
            : "Paste a Codeforces problem ID (e.g. 1950A), URL, or any study link."
        }
        size="md"
      >
        {open && (
          <div className="space-y-4">
            <div className="inline-flex overflow-hidden rounded-[2px] border border-line-soft" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "single"}
                onClick={() => setMode("single")}
                className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                  mode === "single" ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/30"
                }`}
              >
                Single problem / link
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "list"}
                onClick={() => setMode("list")}
                className={`border-l border-line-soft px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                  mode === "list" ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/30"
                }`}
              >
                📋 Paste a list (up to 30)
              </button>
            </div>

            {mode === "single" ? (
              <SingleProblemForm
                pairId={pairId}
                blocks={blocks}
                topics={topics}
                defaultBlockId={defaultBlockId}
                defaultTopicId={defaultTopicId}
                canOrganize={canOrganize}
                onSuccess={close}
                onCancel={close}
              />
            ) : (
              <PasteListForm
                pairId={pairId}
                blocks={blocks}
                topics={topics}
                defaultBlockId={defaultBlockId}
                defaultTopicId={defaultTopicId}
                canOrganize={canOrganize}
                onSuccess={close}
                onCancel={close}
              />
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}
