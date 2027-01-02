"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { FormResult } from "@/components/Flash";
import { NotificationComposerPreview } from "@/components/NotificationComposerPreview";
import { Button } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { Switch } from "@/components/ui/Switch";
import { UserText } from "@/components/UserText";
import type { AudienceReach } from "@/lib/notify-rules";
import { deleteTopicResultAction, saveTopicAction, type CoachState } from "../actions";

export type TopicDialogItem = {
  id: string;
  title: string;
  link: string | null;
  note: string | null;
  blockId: string | null;
  total?: number;
};

function TopicFormBody({
  pairId,
  topic,
  blocks,
  defaultBlockId,
  showNotify,
  traineeReach,
  discordInviteUrl,
  onSuccess,
  onCancel,
}: {
  pairId: string;
  topic?: TopicDialogItem | null;
  blocks: { id: string; name: string }[];
  defaultBlockId: string | null;
  showNotify: boolean;
  traineeReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(saveTopicAction, undefined);
  const [notifyOn, setNotifyOn] = useState(showNotify && !topic);
  const [customizeNotify, setCustomizeNotify] = useState(false);

  useEffect(() => {
    if (state && "ok" in state && state.ok) {
      const t = setTimeout(onSuccess, 0);
      return () => clearTimeout(t);
    }
  }, [state, onSuccess]);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="pair" value={pairId} />
      {topic && <input type="hidden" name="topic" value={topic.id} />}
      <FormResult state={state} />

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="label block">Topic name *</span>
          <input
            name="title"
            dir="auto"
            required
            maxLength={200}
            defaultValue={topic?.title ?? ""}
            placeholder="e.g. Binary search on the answer"
            className="field mt-1 text-sm"
          />
        </label>

        {blocks.length > 0 && (
          <label className="block sm:col-span-2">
            <span className="label block">Training block</span>
            <select
              name="block"
              defaultValue={topic ? (topic.blockId ?? "") : (defaultBlockId ?? "")}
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
      </div>

      <label className="block">
        <span className="label block">Study link (optional)</span>
        <input
          name="link"
          type="url"
          maxLength={500}
          defaultValue={topic?.link ?? ""}
          placeholder="https://cp-algorithms.com/..."
          className="field mt-1 text-sm"
        />
      </label>

      <label className="block">
        <span className="label block">Notes (optional)</span>
        <textarea
          name="note"
          dir="auto"
          maxLength={1000}
          rows={2}
          defaultValue={topic?.note ?? ""}
          placeholder="What to focus on, what to read first"
          className="field mt-1 text-sm"
        />
      </label>

      {showNotify && (
        <div className="space-y-2 border-t border-line-soft pt-3">
          {notifyOn && <input type="hidden" name="notifyTrainee" value="on" />}
          <Switch
            checked={notifyOn}
            onChange={setNotifyOn}
            label="Notify trainee"
            description="Send a coaching update when this topic is saved."
          />
          {notifyOn && (
            <div>
              <button
                type="button"
                onClick={() => setCustomizeNotify((v) => !v)}
                className="cursor-pointer text-xs font-semibold text-ink/70 hover:text-title hover:underline"
              >
                {customizeNotify ? "Hide message preview" : "Customize notification message…"}
              </button>
              {customizeNotify && (
                <div className="mt-2">
                  <NotificationComposerPreview
                    category="coaching"
                    reach={traineeReach}
                    defaultTitle={`Coach ${topic ? "updated" : "added"} a learning topic`}
                    defaultBody="Open your coaching Plan tab on PXL Arena to view the topic and reading notes."
                    previewUrl="/coach"
                    discordInviteUrl={discordInviteUrl}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-line-soft pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Saving…" : topic ? "Save topic" : "Add topic"}
        </Button>
      </div>
    </form>
  );
}

/** Unified `@pxl/ui` Dialog for creating or editing a learning plan topic. */
export function TopicFormDialog({
  open,
  onClose,
  pairId,
  topic,
  blocks = [],
  defaultBlockId = null,
  showNotify = false,
  traineeReach,
  discordInviteUrl,
}: {
  open: boolean;
  onClose: () => void;
  pairId: string;
  topic?: TopicDialogItem | null;
  blocks?: { id: string; name: string }[];
  defaultBlockId?: string | null;
  showNotify?: boolean;
  traineeReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={topic ? "Edit Topic" : "New Learning Topic"}
      description="Organize reading material and linked problems under a topic."
      size="md"
    >
      {open && (
        <TopicFormBody
          key={topic?.id ?? `new-${defaultBlockId ?? "none"}`}
          pairId={pairId}
          topic={topic}
          blocks={blocks}
          defaultBlockId={defaultBlockId}
          showNotify={showNotify}
          traineeReach={traineeReach}
          discordInviteUrl={discordInviteUrl}
          onSuccess={onClose}
          onCancel={onClose}
        />
      )}
    </Dialog>
  );
}

/** Unified `@pxl/ui` Dialog confirming moving a topic to Trash. */
export function DeleteTopicDialog({
  topic,
  onClose,
}: {
  topic: TopicDialogItem | null;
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
      open={Boolean(topic)}
      onClose={handleClose}
      disableClose={pending}
      title="Delete Topic?"
      size="sm"
      footer={
        topic ? (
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
                  const res = await deleteTopicResultAction(topic.id);
                  if (res && "error" in res) setResult(res);
                  else handleClose();
                });
              }}
            >
              {pending ? "Deleting…" : "Delete topic"}
            </Button>
          </>
        ) : undefined
      }
    >
      {topic && (
        <div className="space-y-2 text-sm text-ink/85">
          <FormResult state={result} />
          <p>
            Move <strong className="text-title"><UserText as="span" text={topic.title} /></strong> to Trash?
          </p>
          <p className="text-xs text-ink/70">
            {topic.total
              ? "Its problems stay in the plan (unlinked from this topic). You can restore the topic from Trash within 30 days."
              : "You can restore it from Trash within 30 days."}
          </p>
        </div>
      )}
    </Dialog>
  );
}
