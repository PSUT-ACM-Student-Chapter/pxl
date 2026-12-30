"use client";

import { useState, useTransition } from "react";
import { Badge, Button } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { Switch } from "@/components/ui/Switch";
import { wrapUpIcpcContestAction } from "../../../actions";

/**
 * 1-click Post-Contest Wrap-Up modal (#779):
 * Applies sensible post-contest defaults atomically (Disable Contest Day Mode if safe,
 * Release team's own IDE code, Enable Upsolving, optional Unfreeze & Public AC Solutions).
 */
export function PostContestWrapUpModal({
  open,
  onClose,
  slug,
  contestTitle,
  canGlobalManage,
  dayModeEnabled,
  isFrozen,
  upsolvingEnabled,
  allowOwnTeamCode,
  allowPublicAccepted,
  onCompleted,
}: {
  open: boolean;
  onClose: () => void;
  slug: string;
  contestTitle: string;
  canGlobalManage: boolean;
  dayModeEnabled: boolean;
  isFrozen: boolean;
  upsolvingEnabled: boolean;
  allowOwnTeamCode: boolean;
  allowPublicAccepted: boolean;
  onCompleted: (result: { ok: boolean; message?: string; error?: string }) => void;
}) {
  const [disableDayMode, setDisableDayMode] = useState(canGlobalManage && dayModeEnabled);
  const [releaseOwnCode, setReleaseOwnCode] = useState(!allowOwnTeamCode);
  const [enableUpsolving, setEnableUpsolving] = useState(!upsolvingEnabled);
  const [unfreezeBoard, setUnfreezeBoard] = useState(false);
  const [publishPublicAc, setPublishPublicAc] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const nothingSelected =
    !(canGlobalManage && dayModeEnabled && disableDayMode) &&
    !releaseOwnCode &&
    !enableUpsolving &&
    !(isFrozen && unfreezeBoard) &&
    !publishPublicAc;

  function handleSubmit() {
    if (pending || nothingSelected) return;
    setError(null);
    start(async () => {
      try {
        const res = await wrapUpIcpcContestAction(slug, {
          disableDayMode: canGlobalManage && dayModeEnabled && disableDayMode,
          releaseOwnCode,
          enableUpsolving,
          unfreezeBoard: isFrozen && unfreezeBoard,
          publishPublicAc,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        onCompleted(res);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not complete wrap-up.");
      }
    });
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!pending) onClose();
      }}
      disableClose={pending}
      title="Wrap Up Contest"
      icon="🏁"
      size="md"
      description={`Apply post-contest defaults for ${contestTitle} in one atomic step (logged to the audit trail).`}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={pending || nothingSelected}
            onClick={handleSubmit}
          >
            {pending ? "Applying…" : "Apply Wrap-Up Defaults ✓"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="space-y-3 rounded-[2px] border-[1.5px] border-line-soft bg-panel/60 p-3.5">
          {canGlobalManage && dayModeEnabled && (
            <div className="border-b border-line-soft pb-3">
              <Switch
                checked={disableDayMode}
                onChange={setDisableDayMode}
                label="Disable Contest Day Mode & resume Arena services"
                description="Automatically guarded: skipped if another ICPC contest is running or starting within 30 minutes."
              />
            </div>
          )}

          <Switch
            checked={releaseOwnCode}
            onChange={setReleaseOwnCode}
            label={
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span>Release teams&apos; own IDE workspace code</span>
                {allowOwnTeamCode && <Badge tone="success">Already ON</Badge>}
              </span>
            }
            description="Lets contestants download and review their own submitted & saved code."
          />

          <div className="border-t border-line-soft pt-3">
            <Switch
              checked={enableUpsolving}
              onChange={setEnableUpsolving}
              label={
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <span>Enable Upsolving</span>
                  {upsolvingEnabled && <Badge tone="success">Already ON</Badge>}
                </span>
              }
              description="Opens problem statements and upsolving submissions after the contest."
            />
          </div>

          {isFrozen && (
            <div className="border-t border-line-soft pt-3">
              <Switch
                checked={unfreezeBoard}
                onChange={setUnfreezeBoard}
                label="Unfreeze final scoreboard publicly"
                description="Leave OFF until after the live Ceremony Resolver reveal if hosting a ceremony."
              />
            </div>
          )}

          <div className="border-t border-line-soft pt-3">
            <Switch
              checked={publishPublicAc}
              onChange={setPublishPublicAc}
              label={
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <span>Publish public Accepted solutions</span>
                  {allowPublicAccepted && <Badge tone="success">Already ON</Badge>}
                </span>
              }
              description="Optional: makes Accepted contest submissions viewable by all Arena users."
            />
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-[2px] border-2 border-signal bg-signal/10 px-3 py-2 font-mono text-xs text-rose-800 dark:text-rose-200"
          >
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
