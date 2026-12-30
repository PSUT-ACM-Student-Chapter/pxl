"use client";

import { useActionState, useState } from "react";
import { Dialog } from "@pxl/ui/Dialog";
import { Button, buttonClasses, Inset } from "@/components/ui";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { useKeptForm } from "@/components/useKeptForm";
import { inviteFriendToHiit, type HiitState } from "./actions";

/**
 * Clean modal for sharing a HIIT campaign link (with optional `?ref=` handle)
 * and sending a lightweight in-app invite nudge to another Arena member.
 */
export function InviteFriendDialog({
  open,
  onClose,
  editionId,
  editionSlug,
  editionName,
  myHandle,
  signedIn,
  readOnly = false,
  memberHandles,
}: {
  open: boolean;
  onClose: () => void;
  editionId: string;
  editionSlug: string;
  editionName: string;
  myHandle: string | null;
  signedIn: boolean;
  readOnly?: boolean;
  memberHandles: string[];
}) {
  const [state, action, pending] = useActionState<HiitState, FormData>(inviteFriendToHiit, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  const [copied, setCopied] = useState<"link" | "msg" | null>(null);
  const [copyError, setCopyError] = useState(false);

  const sharePath = `/hiit?edition=${encodeURIComponent(editionSlug)}${myHandle ? `&ref=${encodeURIComponent(myHandle)}` : ""}`;

  const copyText = async (kind: "link" | "msg") => {
    const fullUrl = `${window.location.origin}${sharePath}`;
    const text =
      kind === "link"
        ? fullUrl
        : `🌙 Join me on ${editionName} (PSUT ACM HIIT — a question a day keeps the moon away)!\n${fullUrl}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopyError(false);
      setCopied(kind);
      setTimeout(() => setCopied((p) => (p === kind ? null : p)), 2000);
    } catch {
      setCopyError(true);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} disableClose={pending} title={`Invite a Friend · ${editionName}`} icon="🌙" size="md">
      <div className="space-y-5">
        <Inset tone="info" className="space-y-2.5 text-sm">
          <p className="font-semibold text-title">Shareable campaign link</p>
          <p className="select-all break-all font-mono text-xs text-ink/80">{sharePath}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="primary" size="sm" onClick={() => copyText("link")}>
              {copied === "link" ? "✓ Link copied" : "Copy invite link"}
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => copyText("msg")}>
              {copied === "msg" ? "✓ Message copied" : "Copy Discord / WhatsApp invite"}
            </Button>
          </div>
          {copyError && (
            <p className="text-xs text-ink/75">Clipboard blocked — select and copy the link above manually.</p>
          )}
        </Inset>

        {signedIn && !readOnly && (
          <form ref={ref} onSubmit={onSubmit} className="space-y-3 border-t-2 border-line-soft pt-4">
            <input type="hidden" name="editionId" value={editionId} />
            <div>
              <label className="label block" htmlFor={`hiit-friend-${editionId}`}>
                Send an in-app nudge on PXL Arena
              </label>
              <p className="mt-0.5 text-xs text-ink/70">
                They&apos;ll get a single friendly notification with your invite link (max 5/hour).
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  id={`hiit-friend-${editionId}`}
                  name="handle"
                  list={`hiit-friend-handles-${editionId}`}
                  required
                  placeholder="Codeforces handle (e.g. tourist)"
                  className="field min-w-48 flex-1"
                  autoComplete="off"
                />
                <datalist id={`hiit-friend-handles-${editionId}`}>
                  {memberHandles.map((h) => (
                    <option key={h} value={h} />
                  ))}
                </datalist>
                <SubmitButton
                  pending={pending}
                  pendingText="Sending…"
                  className={buttonClasses({ variant: "primary", size: "sm" })}
                >
                  Send invite ▶
                </SubmitButton>
              </div>
            </div>
            <FormResult state={state} />
          </form>
        )}
      </div>
    </Dialog>
  );
}
