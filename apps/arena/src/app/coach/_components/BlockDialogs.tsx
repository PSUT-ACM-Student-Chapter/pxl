"use client";

import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import { FormResult } from "@/components/Flash";
import { Meter } from "@/components/Meter";
import { NotificationComposerPreview } from "@/components/NotificationComposerPreview";
import { Badge, Button, Card, Inset } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { Switch } from "@/components/ui/Switch";
import { UserText } from "@/components/UserText";
import type { AudienceReach } from "@/lib/notify-rules";
import { deleteBlockResultAction, saveBlockAction, type CoachState } from "../actions";
import { loadBlockReportAction } from "../block-report";

export type BlockSummaryItem = {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
};

export type BlockReportData = {
  done: number;
  total: number;
  final: boolean;
  during: { solves: number; avg: number | null; ratingChange: number | null };
  before: { solves: number; avg: number | null; ratingChange: number | null };
};

const DURATION_PRESETS = [
  { label: "1 week", days: 7 },
  { label: "2 weeks", days: 14 },
  { label: "3 weeks", days: 21 },
  { label: "4 weeks", days: 28 },
] as const;

function addDaysIso(iso: string, delta: number): string {
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms + delta * 86_400_000).toISOString().slice(0, 10);
}

function diffDaysInclusive(startsOn: string, endsOn: string): number | null {
  const a = Date.parse(`${startsOn}T00:00:00Z`);
  const b = Date.parse(`${endsOn}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86_400_000) + 1;
}

const signed = (n: number | null) => (n === null ? "–" : n > 0 ? `+${n}` : String(n));

function BlockFormBody({
  pairId,
  today,
  block,
  existingBlocks,
  showNotify,
  traineeReach,
  discordInviteUrl,
  onSuccess,
  onCancel,
}: {
  pairId: string;
  today: string;
  block?: BlockSummaryItem | null;
  existingBlocks: BlockSummaryItem[];
  showNotify: boolean;
  traineeReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(saveBlockAction, undefined);
  const [name, setName] = useState(block?.name ?? "");
  const [startsOn, setStartsOn] = useState(block?.startsOn ?? today);
  const [endsOn, setEndsOn] = useState(block?.endsOn ?? addDaysIso(today, 13));
  const [notifyOn, setNotifyOn] = useState(showNotify && !block);
  const [customizeNotify, setCustomizeNotify] = useState(false);

  useEffect(() => {
    if (state && "ok" in state && state.ok) {
      const t = setTimeout(onSuccess, 0);
      return () => clearTimeout(t);
    }
  }, [state, onSuccess]);

  const duration = diffDaysInclusive(startsOn, endsOn);
  const overlapping = useMemo(() => {
    if (!startsOn || !endsOn || (duration !== null && duration < 1)) return [];
    return existingBlocks.filter((o) => o.id !== block?.id && startsOn <= o.endsOn && o.startsOn <= endsOn);
  }, [existingBlocks, block?.id, startsOn, endsOn, duration]);

  const applyPreset = (days: number) => {
    const base = startsOn || today;
    setStartsOn(base);
    setEndsOn(addDaysIso(base, days - 1));
  };

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="pair" value={pairId} />
      {block && <input type="hidden" name="block" value={block.id} />}
      <FormResult state={state} />

      <label className="block">
        <span className="label block">Block name *</span>
        <input
          name="name"
          dir="auto"
          required
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Graphs & Shortest Paths"
          className="field mt-1 text-sm"
        />
      </label>

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="label">Duration presets</span>
          {duration !== null && duration >= 1 && (
            <Badge tone="neutral">{duration} day{duration === 1 ? "" : "s"}</Badge>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {DURATION_PRESETS.map((p) => {
            const active = duration === p.days;
            return (
              <button
                key={p.days}
                type="button"
                aria-pressed={active}
                onClick={() => applyPreset(p.days)}
                className={`cursor-pointer rounded-[2px] border px-2.5 py-1 text-xs font-semibold transition-colors pointer-coarse:min-h-10 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                  active
                    ? "border-acm bg-acm text-white"
                    : "border-line-soft bg-surface text-ink hover:border-line hover:bg-sky/35"
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label block">Start date (Amman) *</span>
            <input
              name="starts"
              type="date"
              required
              value={startsOn}
              onChange={(e) => setStartsOn(e.target.value)}
              className="field mt-1 text-sm"
            />
          </label>
          <label className="block">
            <span className="label block">End date *</span>
            <input
              name="ends"
              type="date"
              required
              min={startsOn || undefined}
              value={endsOn}
              onChange={(e) => setEndsOn(e.target.value)}
              className="field mt-1 text-sm"
            />
          </label>
        </div>
      </div>

      {overlapping.length > 0 && (
        <Inset tone="info" className="text-xs">
          Runs alongside{" "}
          <strong>
            {overlapping
              .slice(0, 2)
              .map((o) => o.name)
              .join(", ")}
            {overlapping.length > 2 ? ` +${overlapping.length - 2} more` : ""}
          </strong>
          . Overlapping blocks are supported.
        </Inset>
      )}

      {showNotify && (
        <div className="space-y-2 border-t border-line-soft pt-3">
          {notifyOn && <input type="hidden" name="notifyTrainee" value="on" />}
          <Switch
            checked={notifyOn}
            onChange={setNotifyOn}
            label="Notify trainee"
            description="Send a coaching update when this block is saved."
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
                    defaultTitle={`Coach ${block ? "updated" : "added"} a training block`}
                    defaultBody="Open your coaching plan on PXL Arena to view the block dates and assigned problems."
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
          {pending ? "Saving…" : block ? "Save block" : "Create block"}
        </Button>
      </div>
    </form>
  );
}

/** Unified `@pxl/ui` Dialog to create or edit a training block (overlapping & flexible lengths supported). */
export function BlockFormDialog({
  open,
  onClose,
  pairId,
  today,
  block,
  existingBlocks = [],
  showNotify = false,
  traineeReach,
  discordInviteUrl,
}: {
  open: boolean;
  onClose: () => void;
  pairId: string;
  today: string;
  block?: BlockSummaryItem | null;
  existingBlocks?: BlockSummaryItem[];
  showNotify?: boolean;
  traineeReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={block ? "Edit Training Block" : "New Training Block"}
      description="Group topics, problems, and goals around any date range — blocks can overlap."
      size="md"
    >
      {open && (
        <BlockFormBody
          key={block?.id ?? "new"}
          pairId={pairId}
          today={today}
          block={block}
          existingBlocks={existingBlocks}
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

/** Unified `@pxl/ui` Dialog confirming deletion of any training block (upcoming, active, or past). */
export function DeleteBlockDialog({
  block,
  onClose,
}: {
  block: BlockSummaryItem | null;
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
      open={Boolean(block)}
      onClose={handleClose}
      disableClose={pending}
      title="Delete Training Block?"
      size="sm"
      footer={
        block ? (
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
                  const res = await deleteBlockResultAction(block.id);
                  if (res && "error" in res) setResult(res);
                  else handleClose();
                });
              }}
            >
              {pending ? "Deleting…" : "Delete block"}
            </Button>
          </>
        ) : undefined
      }
    >
      {block && (
        <div className="space-y-2 text-sm text-ink/85">
          <FormResult state={result} />
          <p>
            Delete <strong className="text-title"><UserText as="span" text={block.name} /></strong>?
          </p>
          <p className="text-xs text-ink/70">
            Its problems, topics, and goals won&apos;t be deleted — they&apos;ll stay safely in <strong>General / Backlog</strong>.
          </p>
        </div>
      )}
    </Dialog>
  );
}

/** Inner body freshly mounted per block so each open fetches a fresh on-demand report. */
function BlockReportBody({ pairId, blockId }: { pairId: string; blockId: string }) {
  const [data, setData] = useState<{ report?: BlockReportData; error?: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadBlockReportAction(pairId, blockId)
      .then((res) => {
        if (cancelled) return;
        if ("report" in res) setData({ report: res.report });
        else setData({ error: res.error });
      })
      .catch(() => {
        if (!cancelled) setData({ error: "Couldn't load the block report. Please try again." });
      });
    return () => {
      cancelled = true;
    };
  }, [pairId, blockId]);

  if (!data) {
    return (
      <div className="space-y-3 py-4 text-center text-xs text-ink/70" role="status">
        Loading block report…
      </div>
    );
  }

  if (data.error || !data.report) {
    return (
      <Inset tone="danger" className="text-xs">
        {data.error ?? "Couldn't load the block report."}
      </Inset>
    );
  }

  const { report } = data;
  return (
    <div className="space-y-4">
      {report.total > 0 && (
        <Meter label="Assigned block problems" value={report.done} max={report.total} color="bg-acm">
          {report.done}/{report.total} done
        </Meter>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Card padding="sm" tone="highlight" className="space-y-1.5">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">
            {report.final ? "During block" : "So far"}
          </div>
          <div className="font-term text-2xl font-bold text-title">
            {report.during.solves} solve{report.during.solves === 1 ? "" : "s"}
          </div>
          <div className="text-xs text-ink/75">
            Avg rating: <strong>{report.during.avg ?? "–"}</strong> · Rating Δ:{" "}
            <strong>{signed(report.during.ratingChange)}</strong>
          </div>
        </Card>
        <Card padding="sm" className="space-y-1.5">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">
            Same period before
          </div>
          <div className="font-term text-2xl font-bold text-title">
            {report.before.solves} solve{report.before.solves === 1 ? "" : "s"}
          </div>
          <div className="text-xs text-ink/75">
            Avg rating: <strong>{report.before.avg ?? "–"}</strong> · Rating Δ:{" "}
            <strong>{signed(report.before.ratingChange)}</strong>
          </div>
        </Card>
      </div>
    </div>
  );
}

/** Unified `@pxl/ui` Dialog displaying a block's during-vs-before progress report on demand. */
export function BlockReportDialog({
  pairId,
  block,
  dateRange,
  onClose,
}: {
  pairId: string;
  block: BlockSummaryItem | null;
  dateRange?: string;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={Boolean(block)}
      onClose={onClose}
      title={block ? `Block Report · ${block.name}` : "Block Report"}
      description={dateRange}
      size="md"
      footer={
        <Button type="button" variant="primary" size="sm" onClick={onClose}>
          Done
        </Button>
      }
    >
      {block && <BlockReportBody key={block.id} pairId={pairId} blockId={block.id} />}
    </Dialog>
  );
}
