"use client";

import { useActionState, useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { FormResult } from "@/components/Flash";
import {
  createIdeRoomAction,
  createTeamAction,
  inviteMemberAction,
  joinByCodeAction,
  leaveTeamAction,
  removeMemberAction,
  respondInviteAction,
  transferCaptaincyAction,
  updateTeamAction,
  type ActionState,
} from "../actions";

const INPUT_CLS = "field text-sm";
const LABEL_CLS = "block font-pixel text-[9px] uppercase tracking-wide text-title";
const BTN_DANGER_SM =
  "inline-flex min-h-8 cursor-pointer items-center justify-center gap-1.5 border-2 border-control bg-signal px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] transition-transform hover:opacity-90 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none";

export function CreateTeamForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(createTeamAction, undefined);
  return (
    <form action={action} className="space-y-3.5">
      <FormResult state={state} />
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="team-name" className={LABEL_CLS}>
            Team Name *
          </label>
          <input
            id="team-name"
            name="name"
            required
            minLength={2}
            maxLength={60}
            placeholder="e.g. PSUT Dragons"
            className={`mt-1.5 ${INPUT_CLS}`}
          />
        </div>
        <div>
          <label htmlFor="team-contest" className={LABEL_CLS}>
            Contest / Label (optional)
          </label>
          <input
            id="team-contest"
            name="contestLabel"
            maxLength={48}
            placeholder="Optional — e.g. PCPC 2026, Practice"
            className={`mt-1.5 ${INPUT_CLS}`}
          />
        </div>
      </div>

      <div className="grid items-end gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="team-size" className={LABEL_CLS}>
            Max Size
          </label>
          <select id="team-size" name="maxSize" defaultValue="3" className={`mt-1.5 ${INPUT_CLS}`}>
            <option value="2">2 members (Pair)</option>
            <option value="3">3 members (ICPC)</option>
            <option value="4">4 members</option>
            <option value="5">5 members</option>
          </select>
        </div>
        <div>
          <label htmlFor="team-vis" className={LABEL_CLS}>
            Visibility
          </label>
          <select id="team-vis" name="visibility" defaultValue="public" className={`mt-1.5 ${INPUT_CLS}`}>
            <option value="public">Public (directory)</option>
            <option value="private">Private (members only)</option>
          </select>
        </div>
      </div>

      <div>
        <label htmlFor="team-bio" className={LABEL_CLS}>
          Bio / Goal (optional)
        </label>
        <textarea
          id="team-bio"
          name="bio"
          rows={2}
          maxLength={300}
          placeholder="What are you training for? (visible on the team page)"
          className={`mt-1.5 ${INPUT_CLS}`}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <p className="font-term text-base text-ink/75">
          Your name, PSUT email, student ID, and CF handle are attached automatically.
        </p>
        <button type="submit" disabled={pending} className="btn shrink-0 !px-4 !py-2.5 !text-[10px]">
          {pending ? "CREATING..." : "+ CREATE TEAM"}
        </button>
      </div>
    </form>
  );
}

export function CopyTextButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };
  return (
    <button
      type="button"
      onClick={onCopy}
      title={copied ? "Copied!" : `${label}: ${value}`}
      aria-label={copied ? "Copied" : `${label} ${value}`}
      className="ml-1.5 inline-flex cursor-pointer items-center border border-control/60 bg-panel px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-ink hover:bg-amber hover:text-console"
    >
      {copied ? "✓" : "Copy"}
    </button>
  );
}

export function JoinByCodeForm({ initialCode = "" }: { initialCode?: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(joinByCodeAction, undefined);
  return (
    <form action={action} className="space-y-2.5">
      <FormResult state={state} />
      <div className="flex flex-wrap items-stretch gap-2">
        <input
          name="code"
          defaultValue={initialCode}
          required
          minLength={4}
          maxLength={16}
          placeholder="ENTER JOIN CODE (E.G. DRGN2026)"
          className="field min-w-48 flex-1 font-mono text-sm uppercase tracking-wider"
        />
        <button type="submit" disabled={pending} className="btn shrink-0 !px-4 !py-2 !text-[10px]">
          {pending ? "JOINING..." : "JOIN ▶"}
        </button>
      </div>
    </form>
  );
}

export function InviteMemberForm({
  teamId,
  candidates,
}: {
  teamId: string;
  candidates: { id: string; name: string; cfHandle: string; batch: number | null }[];
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(inviteMemberAction, undefined);
  return (
    <form action={action} className="space-y-2.5">
      <input type="hidden" name="teamId" value={teamId} />
      <FormResult state={state} />
      <div className="flex flex-wrap items-stretch gap-2">
        <input
          name="identifier"
          list="team-invite-candidates"
          required
          placeholder="Codeforces handle or PSUT email..."
          className="field min-w-48 flex-1 text-sm"
        />
        <datalist id="team-invite-candidates">
          {candidates.map((c) => (
            <option
              key={c.id}
              value={c.cfHandle}
              label={`${c.name} (@${c.cfHandle})${c.batch ? ` · ${c.batch}` : ""}`}
            />
          ))}
        </datalist>
        <button type="submit" disabled={pending} className="btn shrink-0 !px-4 !py-2 !text-[10px]">
          {pending ? "SENDING..." : "SEND INVITE"}
        </button>
      </div>
      <p className="font-term text-base text-ink/70">
        Start typing a teammate&apos;s Codeforces handle or university email — they&apos;ll get an in-app, Discord, or email notification per their settings.
      </p>
    </form>
  );
}

export function InviteResponseButtons({ inviteId }: { inviteId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(respondInviteAction, undefined);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <form action={action}>
          <input type="hidden" name="inviteId" value={inviteId} />
          <input type="hidden" name="decision" value="accept" />
          <button
            type="submit"
            disabled={pending}
            className="inline-flex min-h-8 cursor-pointer items-center justify-center border-2 border-control bg-acm px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:bg-acm-dark disabled:opacity-60"
          >
            {pending ? "..." : "✓ Accept"}
          </button>
        </form>
        <form action={action}>
          <input type="hidden" name="inviteId" value={inviteId} />
          <input type="hidden" name="decision" value="decline" />
          <button type="submit" disabled={pending} className="chip disabled:opacity-60">
            Decline
          </button>
        </form>
      </div>
      {state?.error && <p className="font-term text-sm text-signal">{state.error}</p>}
    </div>
  );
}

export function CopyJoinLinkButton({ joinUrl, code }: { joinUrl: string; code: string }) {
  const [copied, setCopied] = useState<"link" | "code" | null>(null);

  const copy = async (text: string, which: "link" | "code") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      setTimeout(() => setCopied(null), 1800);
    } catch {}
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="inline-flex min-h-8 items-center border-2 border-control bg-crt px-3 font-mono text-sm font-semibold tracking-widest text-phosphor">
        {code}
      </code>
      <button type="button" onClick={() => copy(joinUrl, "link")} className="chip">
        {copied === "link" ? "✓ Link copied" : "Copy join link"}
      </button>
      <button type="button" onClick={() => copy(code, "code")} className="chip">
        {copied === "code" ? "✓ Code copied" : "Copy code"}
      </button>
    </div>
  );
}

export function CreateIdeRoomForm({ teamId }: { teamId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(createIdeRoomAction, undefined);
  return (
    <form action={action} className="space-y-2.5">
      <input type="hidden" name="teamId" value={teamId} />
      <FormResult state={state} />
      <div className="flex flex-wrap items-stretch gap-2">
        <input
          name="title"
          required
          minLength={2}
          maxLength={60}
          placeholder="New room name (e.g. PCPC Practice #1, Gym 104128)"
          className="field min-w-48 flex-1 text-sm"
        />
        <button type="submit" disabled={pending} className="btn shrink-0 !px-4 !py-2 !text-[10px]">
          {pending ? "CREATING..." : "+ NEW ROOM"}
        </button>
      </div>
    </form>
  );
}

export function EditTeamForm({
  team,
}: {
  team: {
    id: string;
    name: string;
    contestLabel: string | null;
    bio: string | null;
    maxSize: number;
    visibility: "public" | "private";
  };
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(updateTeamAction, undefined);
  return (
    <form action={action} className="space-y-3.5">
      <input type="hidden" name="teamId" value={team.id} />
      <FormResult state={state} />
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="edit-name" className={LABEL_CLS}>
            Team Name *
          </label>
          <input id="edit-name" name="name" defaultValue={team.name} required minLength={2} maxLength={60} className={`mt-1.5 ${INPUT_CLS}`} />
        </div>
        <div>
          <label htmlFor="edit-contest" className={LABEL_CLS}>
            Contest / Label (optional)
          </label>
          <input
            id="edit-contest"
            name="contestLabel"
            defaultValue={team.contestLabel ?? ""}
            maxLength={48}
            placeholder="Optional — e.g. PCPC 2026, Practice"
            className={`mt-1.5 ${INPUT_CLS}`}
          />
        </div>
      </div>
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="edit-size" className={LABEL_CLS}>
            Max Size
          </label>
          <select id="edit-size" name="maxSize" defaultValue={String(team.maxSize)} className={`mt-1.5 ${INPUT_CLS}`}>
            <option value="2">2 members (Pair)</option>
            <option value="3">3 members (ICPC)</option>
            <option value="4">4 members</option>
            <option value="5">5 members</option>
          </select>
        </div>
        <div>
          <label htmlFor="edit-vis" className={LABEL_CLS}>
            Visibility
          </label>
          <select id="edit-vis" name="visibility" defaultValue={team.visibility} className={`mt-1.5 ${INPUT_CLS}`}>
            <option value="public">Public (directory)</option>
            <option value="private">Private (members only)</option>
          </select>
        </div>
      </div>
      <div>
        <label htmlFor="edit-bio" className={LABEL_CLS}>
          Bio / Goal
        </label>
        <textarea id="edit-bio" name="bio" rows={2} defaultValue={team.bio ?? ""} maxLength={300} className={`mt-1.5 ${INPUT_CLS}`} />
      </div>
      <button type="submit" disabled={pending} className="btn !px-4 !py-2.5 !text-[10px]">
        {pending ? "SAVING..." : "SAVE CHANGES"}
      </button>
    </form>
  );
}

export function MemberManageButtons({
  teamId,
  targetUserId,
  targetName,
  targetRole,
  canTransfer,
}: {
  teamId: string;
  targetUserId: string;
  targetName: string;
  targetRole: "captain" | "member";
  canTransfer: boolean;
}) {
  const [remState, remAction, remPending] = useActionState<ActionState, FormData>(removeMemberAction, undefined);
  const [trState, trAction, trPending] = useActionState<ActionState, FormData>(transferCaptaincyAction, undefined);

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        {canTransfer && targetRole !== "captain" && (
          <form action={trAction}>
            <input type="hidden" name="teamId" value={teamId} />
            <input type="hidden" name="targetUserId" value={targetUserId} />
            <ConfirmButton
              title="TRANSFER CAPTAINCY"
              message={`Make ${targetName} the new team captain? You will become a regular member.`}
              confirmLabel="MAKE CAPTAIN"
              danger={false}
              className="chip"
            >
              {trPending ? "..." : "Make captain"}
            </ConfirmButton>
          </form>
        )}
        <form action={remAction}>
          <input type="hidden" name="teamId" value={teamId} />
          <input type="hidden" name="targetUserId" value={targetUserId} />
          <ConfirmButton
            title="REMOVE MEMBER"
            message={`Remove ${targetName} from this team? They will lose access to private team details and future IDE room launches.`}
            confirmLabel="REMOVE"
            danger
            className={BTN_DANGER_SM}
          >
            {remPending ? "..." : "Remove"}
          </ConfirmButton>
        </form>
      </div>
      {(remState?.error || trState?.error) && (
        <p className="font-term text-sm text-signal">{remState?.error ?? trState?.error}</p>
      )}
    </div>
  );
}

export function LeaveTeamForm({ teamId, isLastMember = false }: { teamId: string; isLastMember?: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(leaveTeamAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="teamId" value={teamId} />
      <FormResult state={state} />
      <ConfirmButton
        title="LEAVE TEAM"
        message={
          isLastMember
            ? "You are the last member on this team. Leaving will archive the team."
            : "Leave this team? You will need a new invite or join link to rejoin."
        }
        confirmLabel="LEAVE TEAM"
        danger
        className={BTN_DANGER_SM}
      >
        {pending ? "Leaving..." : "Leave team"}
      </ConfirmButton>
    </form>
  );
}
