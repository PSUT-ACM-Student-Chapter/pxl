"use client";

import { useActionState, useEffect, useState } from "react";
import { FormResult } from "@/components/Flash";
import { Button } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { assignAction, assignListAction, type CoachState } from "../actions";

export type AddProblemTopicOption = {
  id: string;
  title: string;
  blockId?: string | null;
};

function OrganizeFields({
  blocks,
  topics,
  selectedBlockId,
  selectedTopicId,
  onBlockChange,
  onTopicChange,
}: {
  blocks: { id: string; name: string }[];
  topics: AddProblemTopicOption[];
  selectedBlockId: string;
  selectedTopicId: string;
  onBlockChange: (id: string) => void;
  onTopicChange: (id: string) => void;
}) {
  if (blocks.length === 0 && topics.length === 0) return null;
  const activeTopic = selectedTopicId ? topics.find((t) => t.id === selectedTopicId) ?? null : null;
  const hasTopicBlock = activeTopic !== null && activeTopic.blockId !== undefined;
  const effectiveBlockId = hasTopicBlock ? (activeTopic.blockId ?? "") : selectedBlockId;

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="block" value={effectiveBlockId} />
      {topics.length > 0 && (
        <label className="block">
          <span className="label block">Topic</span>
          <select
            name="topic"
            value={selectedTopicId}
            onChange={(e) => {
              const next = e.target.value;
              onTopicChange(next);
              const found = topics.find((t) => t.id === next);
              if (found && found.blockId !== undefined) {
                onBlockChange(found.blockId ?? "");
              }
            }}
            className="field mt-1 text-sm"
          >
            <option value="">General / no topic</option>
            {topics.map((t) => (
              <option key={t.id} value={t.id} dir="auto">
                {t.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {blocks.length > 0 && (
        <label className="block">
          <span className="label block">Training block</span>
          <select
            value={effectiveBlockId}
            disabled={hasTopicBlock}
            onChange={(e) => onBlockChange(e.target.value)}
            className="field mt-1 text-sm disabled:opacity-65"
          >
            <option value="">No block</option>
            {blocks.map((b) => (
              <option key={b.id} value={b.id} dir="auto">
                {b.name}
              </option>
            ))}
          </select>
          {hasTopicBlock && (
            <span className="mt-1 block text-[11px] text-ink/65">
              Follows the selected topic&apos;s block.
            </span>
          )}
        </label>
      )}
    </div>
  );
}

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
  topics: AddProblemTopicOption[];
  defaultBlockId: string | null;
  defaultTopicId: string | null;
  canOrganize: boolean;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(assignAction, undefined);
  const initialTopic = defaultTopicId ? topics.find((t) => t.id === defaultTopicId) : undefined;
  const [selectedTopicId, setSelectedTopicId] = useState(defaultTopicId ?? "");
  const [selectedBlockId, setSelectedBlockId] = useState(
    initialTopic && initialTopic.blockId !== undefined ? (initialTopic.blockId ?? "") : (defaultBlockId ?? ""),
  );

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
      {canOrganize && (
        <OrganizeFields
          blocks={blocks}
          topics={topics}
          selectedBlockId={selectedBlockId}
          selectedTopicId={selectedTopicId}
          onBlockChange={setSelectedBlockId}
          onTopicChange={setSelectedTopicId}
        />
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>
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
  topics: AddProblemTopicOption[];
  defaultBlockId: string | null;
  defaultTopicId: string | null;
  canOrganize: boolean;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(assignListAction, undefined);
  const initialTopic = defaultTopicId ? topics.find((t) => t.id === defaultTopicId) : undefined;
  const [selectedTopicId, setSelectedTopicId] = useState(defaultTopicId ?? "");
  const [selectedBlockId, setSelectedBlockId] = useState(
    initialTopic && initialTopic.blockId !== undefined ? (initialTopic.blockId ?? "") : (defaultBlockId ?? ""),
  );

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
      {canOrganize && (
        <OrganizeFields
          blocks={blocks}
          topics={topics}
          selectedBlockId={selectedBlockId}
          selectedTopicId={selectedTopicId}
          onBlockChange={setSelectedBlockId}
          onTopicChange={setSelectedTopicId}
        />
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>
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
 * - `canOrganize`: true for coaches AND self-coaches (shows Block & Topic pickers, syncing topic -> block).
 * - `isSelfAddon`: true only when a paired trainee adds a personal `Self` item alongside their coach's plan.
 * - Supports both uncontrolled trigger mode and controlled `open`/`onClose` mode (to avoid mounting duplicate dialogs).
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
  open: controlledOpen,
  onClose: controlledOnClose,
  hideTrigger = false,
}: {
  pairId: string;
  blocks?: { id: string; name: string }[];
  topics?: AddProblemTopicOption[];
  defaultBlockId?: string | null;
  defaultTopicId?: string | null;
  triggerLabel?: string;
  triggerVariant?: "primary" | "secondary";
  canOrganize?: boolean;
  isSelfAddon?: boolean;
  open?: boolean;
  onClose?: () => void;
  hideTrigger?: boolean;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [mode, setMode] = useState<"single" | "list">("single");
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const close = () => {
    setMode("single");
    if (isControlled) controlledOnClose?.();
    else setUncontrolledOpen(false);
  };

  const formKey = `${mode}-${defaultBlockId ?? "none"}-${defaultTopicId ?? "none"}`;

  return (
    <>
      {!hideTrigger && (
        <Button
          type="button"
          variant={triggerVariant}
          size="sm"
          onClick={() => {
            setMode("single");
            setUncontrolledOpen(true);
          }}
        >
          {triggerLabel}
        </Button>
      )}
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
                className={`cursor-pointer px-3 py-1.5 text-xs font-semibold pointer-coarse:min-h-10 focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber ${
                  mode === "single" ? "bg-acm text-white" : "bg-surface text-ink hover:bg-sky/30"
                }`}
              >
                Single problem / link
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "list"}
                onClick={() => setMode("list")}
                className={`cursor-pointer border-l border-line-soft px-3 py-1.5 text-xs font-semibold pointer-coarse:min-h-10 focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber ${
                  mode === "list" ? "bg-acm text-white" : "bg-surface text-ink hover:bg-sky/30"
                }`}
              >
                📋 Paste a list (up to 30)
              </button>
            </div>

            {mode === "single" ? (
              <SingleProblemForm
                key={formKey}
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
                key={formKey}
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
