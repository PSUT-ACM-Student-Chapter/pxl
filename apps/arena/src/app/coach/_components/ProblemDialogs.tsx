"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { FormResult } from "@/components/Flash";
import { Button, Inset } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { UserText } from "@/components/UserText";
import { problemUrl } from "@/lib/cf-urls";
import { toAmmanInput } from "@/lib/track-input";
import { assignAction, editAssignmentAction, unassignResultAction, type CoachState } from "../actions";
import { FeedbackForm, HintForm } from "../forms";

export type EditableProblemItem = {
  id: string;
  problemKey: string;
  name: string;
  link: string;
  note: string | null;
  dueAt: string | null;
  blockId: string | null;
  topicId: string | null;
  isLink: boolean;
  startedAt: string | null;
  solvedAt: string | null;
};

export type ProblemHintItem = {
  id: string;
  position: number;
  body: string | null;
  afterMin: number;
  unlocked: boolean;
  unlocksAt: string | null;
  openedAt: string | null;
};

export type UnsolvedTryItem = {
  key: string;
  name: string;
  rating: number | null;
  wrong: number;
  firstLabel: string;
};

function EditProblemFormBody({
  item,
  blocks,
  topics,
  onSuccess,
  onCancel,
}: {
  item: EditableProblemItem;
  blocks: { id: string; name: string }[];
  topics: { id: string; title: string; blockId: string | null }[];
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(editAssignmentAction, undefined);
  const [selectedTopicId, setSelectedTopicId] = useState(item.topicId ?? "");
  const [selectedBlockId, setSelectedBlockId] = useState(item.blockId ?? "");

  useEffect(() => {
    if (state && "ok" in state && state.ok) {
      const t = setTimeout(onSuccess, 0);
      return () => clearTimeout(t);
    }
  }, [state, onSuccess]);

  const activeTopic = selectedTopicId ? topics.find((t) => t.id === selectedTopicId) ?? null : null;
  const effectiveBlockId = activeTopic ? (activeTopic.blockId ?? "") : selectedBlockId;

  return (
    <form action={action} className="space-y-3.5">
      <input type="hidden" name="assignment" value={item.id} />
      <input type="hidden" name="organizePresent" value="1" />
      <input type="hidden" name="block" value={effectiveBlockId} />
      <FormResult state={state} />

      <label className="block">
        <span className="label block">Codeforces ID or link *</span>
        <input
          name="problem"
          required
          maxLength={300}
          defaultValue={item.link}
          className="field mt-1 text-sm"
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label block">Name</span>
          <input
            name="name"
            dir="auto"
            maxLength={200}
            defaultValue={item.name}
            className="field mt-1 text-sm"
          />
        </label>
        <label className="block">
          <span className="label block">Due date (Amman, optional)</span>
          <input
            name="due"
            type="datetime-local"
            defaultValue={item.dueAt ? toAmmanInput(new Date(item.dueAt)) : ""}
            className="field mt-1 text-sm"
          />
        </label>
      </div>

      <label className="block">
        <span className="label block">Note (optional)</span>
        <input
          name="note"
          dir="auto"
          maxLength={300}
          defaultValue={item.note ?? ""}
          placeholder="Hint, goal, or focus for this problem"
          className="field mt-1 text-sm"
        />
      </label>

      {(blocks.length > 0 || topics.length > 0) && (
        <div className="grid gap-3 border-t border-line-soft pt-3 sm:grid-cols-2">
          {topics.length > 0 && (
            <label className="block">
              <span className="label block">Topic</span>
              <select
                name="topic"
                value={selectedTopicId}
                onChange={(e) => {
                  const next = e.target.value;
                  setSelectedTopicId(next);
                  const found = topics.find((t) => t.id === next);
                  if (found) setSelectedBlockId(found.blockId ?? "");
                }}
                className="field mt-1 text-sm"
              >
                <option value="">General / No topic</option>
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
                disabled={Boolean(activeTopic)}
                onChange={(e) => setSelectedBlockId(e.target.value)}
                className="field mt-1 text-sm disabled:opacity-65"
              >
                <option value="">General / No block</option>
                {blocks.map((b) => (
                  <option key={b.id} value={b.id} dir="auto">
                    {b.name}
                  </option>
                ))}
              </select>
              {activeTopic && (
                <span className="mt-1 block text-[11px] text-ink/65">
                  Follows this topic&apos;s block automatically.
                </span>
              )}
            </label>
          )}
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-line-soft pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}

/** Single unified Dialog for editing a problem's link, name, note, due date, topic, and block. */
export function EditProblemDialog({
  item,
  blocks,
  topics,
  onClose,
}: {
  item: EditableProblemItem | null;
  blocks: { id: string; name: string }[];
  topics: { id: string; title: string; blockId: string | null }[];
  onClose: () => void;
}) {
  return (
    <Dialog
      open={Boolean(item)}
      onClose={onClose}
      title="Edit Problem"
      description={item ? (item.isLink ? item.name : `${item.problemKey.replace("-", "")} · ${item.name}`) : undefined}
      size="md"
    >
      {item && (
        <EditProblemFormBody
          key={item.id}
          item={item}
          blocks={blocks}
          topics={topics}
          onSuccess={onClose}
          onCancel={onClose}
        />
      )}
    </Dialog>
  );
}

/** Unified Dialog for managing timed hints on an assigned problem. */
export function HintsDialog({
  item,
  hints,
  onClose,
}: {
  item: EditableProblemItem | null;
  hints: ProblemHintItem[];
  onClose: () => void;
}) {
  return (
    <Dialog
      open={Boolean(item)}
      onClose={onClose}
      title={item?.startedAt ? "Timed Hints (Started)" : "Timed Hints"}
      description={item ? `${item.isLink ? "" : `${item.problemKey.replace("-", "")} · `}${item.name}` : undefined}
      size="md"
      footer={
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      {item && (
        <HintForm
          key={item.id}
          assignment={item.id}
          hints={hints.map((h) => ({
            body: h.body,
            afterMin: h.afterMin,
            openedAt: h.openedAt ? new Date(h.openedAt) : null,
          }))}
        />
      )}
    </Dialog>
  );
}

/** Unified Dialog for sending coach feedback on a solved problem. */
export function FeedbackDialog({
  pairId,
  item,
  onClose,
}: {
  pairId: string;
  item: EditableProblemItem | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={Boolean(item)}
      onClose={onClose}
      title="Send Problem Feedback"
      description={item ? `${item.isLink ? "" : `${item.problemKey.replace("-", "")} · `}${item.name}` : undefined}
      size="md"
      footer={
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      {item && <FeedbackForm key={item.id} pair={pairId} assignment={item.id} />}
    </Dialog>
  );
}

/** Unified `@pxl/ui` Dialog confirming removing an assigned problem from the plan. */
export function RemoveProblemDialog({
  item,
  onClose,
}: {
  item: EditableProblemItem | null;
  onClose: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<CoachState>(undefined);

  const handleClose = () => {
    setResult(undefined);
    onClose();
  };

  return (
    <Dialog
      open={Boolean(item)}
      onClose={handleClose}
      disableClose={pending}
      title="Remove Problem?"
      size="sm"
      footer={
        item ? (
          <>
            <Button type="button" variant="ghost" size="sm" onClick={handleClose} disabled={pending}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={pending}
              onClick={() => {
                setResult(undefined);
                startTransition(async () => {
                  const res = await unassignResultAction(item.id);
                  if (res && "error" in res) setResult(res);
                  else handleClose();
                });
              }}
            >
              {pending ? "Removing…" : "Remove"}
            </Button>
          </>
        ) : undefined
      }
    >
      {item && (
        <div className="space-y-2">
          <FormResult state={result} />
          <p className="text-sm text-ink/85">
            Remove{" "}
            <strong className="text-title">
              {item.isLink ? <UserText as="span" text={item.name} /> : item.problemKey.replace("-", "")}
            </strong>{" "}
            from the plan?
          </p>
        </div>
      )}
    </Dialog>
  );
}

function TryAssignRow({
  pairId,
  item,
  blockId,
}: {
  pairId: string;
  item: UnsolvedTryItem;
  blockId: string;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(assignAction, undefined);
  const assigned = Boolean(state && "ok" in state && state.ok);

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <a
          href={problemUrl(item.key)}
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-title hover:underline"
        >
          {item.key.replace("-", "")} · <UserText as="span" text={item.name} /> ↗
        </a>
        <p className="text-xs text-ink/65">
          {item.rating ? `*${item.rating} · ` : ""}
          {item.wrong} wrong · tried {item.firstLabel}
        </p>
        {state && "error" in state && <p className="text-xs text-signal">{state.error}</p>}
      </div>
      <form action={action}>
        <input type="hidden" name="pair" value={pairId} />
        <input type="hidden" name="problem" value={item.key} />
        <input type="hidden" name="block" value={blockId} />
        <Button type="submit" variant={assigned ? "ghost" : "secondary"} size="sm" disabled={pending || assigned}>
          {assigned ? "✓ Added" : pending ? "Adding…" : "+ Assign"}
        </Button>
      </form>
    </li>
  );
}

function UnsolvedTriesBody({
  pairId,
  tries,
  blocks,
  defaultBlockId,
}: {
  pairId: string;
  tries: UnsolvedTryItem[];
  blocks: { id: string; name: string }[];
  defaultBlockId: string | null;
}) {
  const [targetBlock, setTargetBlock] = useState(
    defaultBlockId && blocks.some((b) => b.id === defaultBlockId) ? defaultBlockId : "",
  );

  return (
    <div className="space-y-3">
      {blocks.length > 0 && (
        <label className="block">
          <span className="label block">Assign into block</span>
          <select
            value={targetBlock}
            onChange={(e) => setTargetBlock(e.target.value)}
            className="field mt-1 text-sm"
          >
            <option value="">General / No block</option>
            {blocks.map((b) => (
              <option key={b.id} value={b.id} dir="auto">
                {b.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {tries.length === 0 ? (
        <Inset tone="neutral" className="text-sm text-ink/75">
          No recent unsolved tries to suggest.
        </Inset>
      ) : (
        <ul className="divide-y divide-line-soft">
          {tries.map((t) => (
            <TryAssignRow key={t.key} pairId={pairId} item={t} blockId={targetBlock} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** Clean `@pxl/ui` Dialog listing recent unsolved Codeforces tries for 1-click assignment into a block. */
export function UnsolvedTriesDialog({
  open,
  onClose,
  pairId,
  tries,
  blocks,
  defaultBlockId,
}: {
  open: boolean;
  onClose: () => void;
  pairId: string;
  tries: UnsolvedTryItem[];
  blocks: { id: string; name: string }[];
  defaultBlockId: string | null;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Unsolved Tries (${tries.length})`}
      description="Recent Codeforces problems they attempted without solving — assign any in one click."
      size="md"
      footer={
        <Button type="button" variant="primary" size="sm" onClick={onClose}>
          Done
        </Button>
      }
    >
      {open && (
        <UnsolvedTriesBody
          key={`${defaultBlockId ?? "none"}-${blocks.length}`}
          pairId={pairId}
          tries={tries}
          blocks={blocks}
          defaultBlockId={defaultBlockId}
        />
      )}
    </Dialog>
  );
}
