"use client";

import { useActionState, useEffect, useState } from "react";
import { FormResult } from "@/components/Flash";
import { Handle } from "@/components/Handle";
import { Badge, Button, Card, Inset } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { UserText } from "@/components/UserText";
import type { OpenTeamCoachItem, TeamOfferItem } from "@/lib/team-coaching";
import {
  acceptTeamOfferAction,
  addTeamAssignmentAction,
  addTeamAssignmentListAction,
  addTeamNoteAction,
  assignTeamCoachAction,
  createTeamCoachingIdeRoomAction,
  declineTeamOfferAction,
  joinTeamPoolAction,
  leaveTeamPoolAction,
  starTeamCoachAction,
  type TeamCoachingActionState,
} from "../actions";

/** Manager form to directly assign a team coach — 1:1 teammate linking is opt-in (unchecked by default). */
export function AssignTeamCoachForm({
  teams,
  coaches,
}: {
  teams: { id: string; name: string; contestLabel: string | null }[];
  coaches: { id: string; name: string; cfHandle: string | null; acceptsTeams?: boolean }[];
}) {
  const [state, action, pending] = useActionState<TeamCoachingActionState, FormData>(
    assignTeamCoachAction,
    undefined,
  );
  return (
    <form action={action} className="space-y-3">
      <FormResult state={state} />
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label block">Team *</span>
          <select name="teamId" required className="field mt-1 text-sm">
            <option value="">Select a team…</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.contestLabel ? ` (${t.contestLabel})` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label block">Coach *</span>
          <select name="coachId" required className="field mt-1 text-sm">
            <option value="">Select an approved coach…</option>
            {coaches.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.cfHandle ? ` (@${c.cfHandle})` : ""}
                {c.acceptsTeams ? " · accepting teams" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex items-start gap-2 rounded-[2px] border border-line-soft bg-panel/70 px-3 py-2 text-xs text-ink/85 cursor-pointer">
        <input type="checkbox" name="linkMembersOneOnOne" className="mt-0.5 h-4 w-4 accent-acm" />
        <span>
          <strong>Also link uncoached teammates as 1:1 trainees</strong> under this coach (optional — leaves existing
          1:1 pairs untouched; off by default so teammates&apos; 1:1 pool/offers aren&apos;t disrupted).
        </span>
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink/70">
          Any approved coach or Team Coach role holder can be assigned.
        </p>
        <Button type="submit" variant="primary" size="sm" disabled={pending || teams.length === 0 || coaches.length === 0}>
          {pending ? "Assigning…" : "+ Assign coach"}
        </Button>
      </div>
    </form>
  );
}

function AddTeamAssignmentFormBody({
  teamId,
  onClose,
}: {
  teamId: string;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<"problem" | "gym" | "link">("problem");
  const [state, action, pending] = useActionState<TeamCoachingActionState, FormData>(
    addTeamAssignmentAction,
    undefined,
  );

  useEffect(() => {
    if (state?.ok) {
      const t = setTimeout(onClose, 0);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);

  return (
    <form action={action} className="space-y-3.5">
      <input type="hidden" name="teamId" value={teamId} />
      <FormResult state={state} />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="label block">Type</span>
          <select
            name="kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as "problem" | "gym" | "link")}
            className="field mt-1 text-sm"
          >
            <option value="problem">CF Problem</option>
            <option value="gym">Virtual / Gym</option>
            <option value="link">Study Link / Task</option>
          </select>
        </label>
        <label className="block sm:col-span-2">
          <span className="label block">
            {kind === "problem" ? "CF Problem Key or URL *" : "URL (optional)"}
          </span>
          <input
            name="problemOrUrl"
            required={kind === "problem"}
            placeholder={
              kind === "problem"
                ? "e.g. 1950E, 104128A, or https://codeforces.com/..."
                : "https://codeforces.com/gym/..."
            }
            className="field mt-1 text-sm"
          />
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block sm:col-span-2">
          <span className="label block">
            {kind === "problem" ? "Label (optional)" : "Title *"}
          </span>
          <input
            name="title"
            required={kind !== "problem"}
            maxLength={120}
            placeholder={
              kind === "problem"
                ? "Defaults to CF key"
                : kind === "gym"
                  ? "e.g. NERC 2024 Virtual + Upsolve A–F"
                  : "e.g. Review Segment Tree Lazy notes"
            }
            className="field mt-1 text-sm"
          />
        </label>
        <label className="block">
          <span className="label block">Due date</span>
          <input name="dueDate" type="date" className="field mt-1 text-sm" />
        </label>
      </div>

      <label className="block">
        <span className="label block">Note (optional)</span>
        <input
          name="note"
          maxLength={400}
          placeholder="e.g. Split A–C first, then pair on D in the IDE room"
          className="field mt-1 text-sm"
        />
      </label>

      <div className="flex justify-end gap-2 border-t border-line-soft pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Adding…" : "Add to plan"}
        </Button>
      </div>
    </form>
  );
}

/** Clean Dialog to add a practice problem, virtual gym, or study link to a team workspace. */
export function AddTeamAssignmentDialog({
  teamId,
  triggerLabel = "+ Add item",
}: {
  teamId: string;
  triggerLabel?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button type="button" variant="primary" size="sm" onClick={() => setOpen(true)}>
        {triggerLabel}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Add Practice Item"
        description="Codeforces problems auto-track solves for every teammate."
        size="md"
      >
        {open && <AddTeamAssignmentFormBody teamId={teamId} onClose={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}

function PasteTeamListFormBody({ teamId, onClose }: { teamId: string; onClose: () => void }) {
  const [state, action, pending] = useActionState<TeamCoachingActionState, FormData>(
    addTeamAssignmentListAction,
    undefined,
  );

  useEffect(() => {
    if (state?.ok) {
      const t = setTimeout(onClose, 0);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);

  return (
    <form action={action} className="space-y-3.5">
      <input type="hidden" name="teamId" value={teamId} />
      <FormResult state={state} />
      <label className="block">
        <span className="label block">Problems or links (one per line, up to 30) *</span>
        <textarea
          name="list"
          required
          rows={5}
          maxLength={5000}
          placeholder={"1950E\n104128A\nDP warmup | https://codeforces.com/problemset/problem/1900/C"}
          className="field mt-1 font-mono text-xs"
        />
      </label>
      <div className="flex justify-end gap-2 border-t border-line-soft pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Adding…" : "Add problems"}
        </Button>
      </div>
    </form>
  );
}

/** Clean Dialog to bulk-paste up to 30 CF problems or links onto a team plan. */
export function PasteTeamListDialog({ teamId }: { teamId: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(true)}>
        📋 Paste list
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Paste Problem List"
        description="Paste up to 30 Codeforces IDs or URLs (one per line, or separated by commas/spaces). Supports `Label | URL`."
        size="md"
      >
        {open && <PasteTeamListFormBody teamId={teamId} onClose={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}

function AddTeamNoteFormBody({
  teamId,
  visibility,
  onClose,
}: {
  teamId: string;
  visibility: "shared" | "coach_only";
  onClose: () => void;
}) {
  const [state, action, pending] = useActionState<TeamCoachingActionState, FormData>(
    addTeamNoteAction,
    undefined,
  );

  useEffect(() => {
    if (state?.ok) {
      const t = setTimeout(onClose, 0);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);

  return (
    <form action={action} className="space-y-3.5">
      <input type="hidden" name="teamId" value={teamId} />
      <input type="hidden" name="visibility" value={visibility} />
      <FormResult state={state} />
      <label className="block">
        <span className="label block">
          {visibility === "shared" ? "Shared note *" : "Private coach note *"}
        </span>
        <textarea
          name="body"
          required
          minLength={2}
          maxLength={1200}
          rows={4}
          placeholder={
            visibility === "shared"
              ? "Post-virtual takeaways, topic ownership, or session feedback…"
              : "Private coaching observations…"
          }
          className="field mt-1 text-sm"
        />
      </label>
      <div className="flex justify-end gap-2 border-t border-line-soft pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Saving…" : visibility === "shared" ? "Post note" : "Save private note"}
        </Button>
      </div>
    </form>
  );
}

/** Clean Dialog to post a shared team/feedback note or private coach note. */
export function AddTeamNoteDialog({
  teamId,
  visibility,
  triggerLabel,
  triggerVariant = "primary",
}: {
  teamId: string;
  visibility: "shared" | "coach_only";
  triggerLabel: string;
  triggerVariant?: "primary" | "secondary";
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button type="button" variant={triggerVariant} size="sm" onClick={() => setOpen(true)}>
        {triggerLabel}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={visibility === "shared" ? "Post Shared Note / Playbook" : "Save Private Coach Note"}
        description={
          visibility === "shared"
            ? "Visible to the whole team and assigned coaches (notifies teammates)."
            : "Strictly hidden from team members — visible only to assigned coaches and Team Coaching Managers."
        }
        size="md"
      >
        {open && <AddTeamNoteFormBody teamId={teamId} visibility={visibility} onClose={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}

function CreateTeamIdeRoomFormBody({ teamId, onClose }: { teamId: string; onClose: () => void }) {
  const [state, action, pending] = useActionState<TeamCoachingActionState, FormData>(
    createTeamCoachingIdeRoomAction,
    undefined,
  );

  useEffect(() => {
    if (state?.ok) {
      const t = setTimeout(onClose, 0);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);

  return (
    <form action={action} className="space-y-3.5">
      <input type="hidden" name="teamId" value={teamId} />
      <FormResult state={state} />
      <label className="block">
        <span className="label block">Room title *</span>
        <input
          name="title"
          required
          minLength={2}
          maxLength={60}
          placeholder="e.g. NERC Virtual Session #2"
          className="field mt-1 text-sm"
        />
      </label>
      <div className="flex justify-end gap-2 border-t border-line-soft pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Creating…" : "Create room"}
        </Button>
      </div>
    </form>
  );
}

/** Clean Dialog to create a team-only shared PXL IDE room. */
export function CreateTeamIdeRoomDialog({ teamId }: { teamId: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(true)}>
        + New IDE room
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="New Team PXL IDE Room"
        description="Creates a passcode-locked collaborative IDE workspace for your team and coaches."
        size="sm"
      >
        {open && <CreateTeamIdeRoomFormBody teamId={teamId} onClose={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}

function JoinTeamPoolFormBody({
  teamId,
  poolEntry,
  onClose,
}: {
  teamId: string;
  poolEntry: { note: string | null; joinedAt: Date } | null;
  onClose: () => void;
}) {
  const [state, action, pending] = useActionState<TeamCoachingActionState, FormData>(
    joinTeamPoolAction,
    undefined,
  );

  useEffect(() => {
    if (state?.ok) {
      const t = setTimeout(onClose, 0);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);

  return (
    <form action={action} className="space-y-3.5">
      <input type="hidden" name="teamId" value={teamId} />
      <FormResult state={state} />
      <label className="block">
        <span className="label block">What are you preparing for? (optional)</span>
        <textarea
          name="note"
          rows={3}
          maxLength={300}
          defaultValue={poolEntry?.note ?? ""}
          placeholder="e.g. Preparing for PCPC — we want weekly 5h virtual reviews and help with DP/graphs."
          className="field mt-1 text-sm"
        />
      </label>
      <div className="flex justify-end gap-2 border-t border-line-soft pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Saving…" : poolEntry ? "Save note" : "Join pool"}
        </Button>
      </div>
    </form>
  );
}

function AcceptTeamOfferFormBody({
  offer,
  teamName,
  onClose,
}: {
  offer: TeamOfferItem;
  teamName: string;
  onClose: () => void;
}) {
  const [state, action, pending] = useActionState<TeamCoachingActionState, FormData>(
    acceptTeamOfferAction,
    undefined,
  );

  useEffect(() => {
    if (state?.ok) {
      const t = setTimeout(onClose, 0);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="offerId" value={offer.id} />
      <FormResult state={state} />
      <p className="text-sm text-ink/85">
        Start coaching <strong>{teamName}</strong> with{" "}
        <strong>{offer.handle ? `@${offer.handle}` : offer.name}</strong>? Any
        existing team goals and practice items stay in your workspace.
      </p>
      <label className="flex items-start gap-2 rounded-[2px] border border-line-soft bg-panel/70 px-3 py-2 text-xs text-ink/85 cursor-pointer">
        <input type="checkbox" name="linkMembersOneOnOne" className="mt-0.5 h-4 w-4 accent-acm" />
        <span>
          Also link teammates without a 1:1 coach or pending 1:1 offers as 1:1 trainees under this coach (optional — off by default).
        </span>
      </label>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Accepting…" : "Accept offer"}
        </Button>
      </div>
    </form>
  );
}

/** Captain Team Pool panel + Dialog for joining the team coaching pool, starring coaches, and accepting offers (#509). */
export function TeamPoolPanel({
  teamId,
  teamName,
  isCaptain,
  writable,
  poolEntry,
  offers,
  openCoaches,
}: {
  teamId: string;
  teamName: string;
  isCaptain: boolean;
  writable: boolean;
  poolEntry: { note: string | null; joinedAt: Date } | null;
  offers: TeamOfferItem[];
  openCoaches: OpenTeamCoachItem[];
}) {
  const [poolDialogOpen, setPoolDialogOpen] = useState(false);
  const [coachesDialogOpen, setCoachesDialogOpen] = useState(false);
  const [acceptingOffer, setAcceptingOffer] = useState<TeamOfferItem | null>(null);

  return (
    <div className="space-y-3">
      {/* Incoming team offers */}
      {offers.length > 0 && (
        <Card padding="md" className="space-y-3 border-phosphor">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-title">
              Incoming Coach Offer{offers.length === 1 ? "" : "s"} ({offers.length})
            </p>
            <Badge tone="success">Action needed</Badge>
          </div>
          <div className="space-y-2.5">
            {offers.map((o) => (
              <div
                key={o.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-[2px] border border-line-soft bg-panel/60 p-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm">
                    {o.handle ? <Handle handle={o.handle} rating={o.rating} /> : <span className="font-semibold">{o.name}</span>}
                    <span className="text-xs text-ink/70">offered to coach {teamName}</span>
                  </div>
                  {o.message && (
                    <div className="border-l-2 border-acm bg-surface px-2.5 py-1 text-xs text-ink/85">
                      <UserText text={`“${o.message}”`} />
                    </div>
                  )}
                </div>
                {isCaptain && writable ? (
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="primary" size="sm" onClick={() => setAcceptingOffer(o)}>
                      Accept ▶
                    </Button>
                    <form action={declineTeamOfferAction}>
                      <input type="hidden" name="offerId" value={o.id} />
                      <Button type="submit" variant="ghost" size="sm">
                        Decline
                      </Button>
                    </form>
                  </div>
                ) : (
                  <span className="text-xs text-ink/65">Captain can accept</span>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Pool status bar */}
      <Inset tone={poolEntry ? "info" : "neutral"} className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          {poolEntry ? (
            <>
              <p className="text-sm font-semibold text-title">In the Team Coaching Pool</p>
              <p className="text-xs text-ink/75">
                {poolEntry.note
                  ? poolEntry.note
                  : isCaptain
                    ? "Star available coaches so they see your team at the top of their pool."
                    : "Your captain put this team in the pool — waiting for coach offers."}
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold text-title">Self-Coached Team Mode</p>
              <p className="text-xs text-ink/75">
                Everyone on {teamName} can add team goals, practice problems, and notes right now.{" "}
                {isCaptain ? "Want a coach too? Join the coaching pool anytime." : "Ask your captain to join the pool if you want a coach."}
              </p>
            </>
          )}
        </div>

        {isCaptain && writable && (
          <div className="flex flex-wrap items-center gap-2">
            {poolEntry ? (
              <>
                <Button type="button" variant="primary" size="sm" onClick={() => setCoachesDialogOpen(true)}>
                  ★ Star coaches ({openCoaches.length})
                </Button>
                <Button type="button" variant="secondary" size="sm" onClick={() => setPoolDialogOpen(true)}>
                  Edit note
                </Button>
                <form action={leaveTeamPoolAction}>
                  <input type="hidden" name="teamId" value={teamId} />
                  <Button type="submit" variant="ghost" size="sm">
                    Leave pool
                  </Button>
                </form>
              </>
            ) : (
              <Button type="button" variant="primary" size="sm" onClick={() => setPoolDialogOpen(true)}>
                Find a team coach ▶
              </Button>
            )}
          </div>
        )}
      </Inset>

      {/* Join / Edit Team Pool Dialog */}
      <Dialog
        open={poolDialogOpen}
        onClose={() => setPoolDialogOpen(false)}
        title={poolEntry ? "Update Team Pool Note" : "Join the Team Coaching Pool"}
        description="Coaches accepting teams will see your roster, focus areas, and this note."
        size="sm"
      >
        {poolDialogOpen && (
          <JoinTeamPoolFormBody teamId={teamId} poolEntry={poolEntry} onClose={() => setPoolDialogOpen(false)} />
        )}
      </Dialog>

      {/* Star Available Team Coaches Dialog */}
      <Dialog
        open={coachesDialogOpen}
        onClose={() => setCoachesDialogOpen(false)}
        title={`Available Team Coaches (${openCoaches.length})`}
        description="Star coaches you'd like to work with — your team will appear at the top of their Pool."
        size="md"
        footer={
          <Button type="button" variant="primary" size="sm" onClick={() => setCoachesDialogOpen(false)}>
            Done
          </Button>
        }
      >
        {openCoaches.length === 0 ? (
          <Inset tone="neutral" className="text-sm text-ink/75">
            No coaches with open slots are accepting teams right now — stay in the pool and they&apos;ll see you as soon as a slot opens.
          </Inset>
        ) : (
          <div className="space-y-2.5">
            {openCoaches.map((c) => (
              <Card key={c.id} padding="sm" className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Handle handle={c.handle} rating={c.rating} />
                    <Badge tone="neutral">{c.capacity - c.trainees} free slot{c.capacity - c.trainees === 1 ? "" : "s"}</Badge>
                  </div>
                  {c.bio && <UserText className="text-xs text-ink/75" text={c.bio} />}
                </div>
                <form action={starTeamCoachAction}>
                  <input type="hidden" name="teamId" value={teamId} />
                  <input type="hidden" name="coachId" value={c.id} />
                  <input type="hidden" name="on" value={c.starred ? "0" : "1"} />
                  <Button type="submit" variant={c.starred ? "primary" : "secondary"} size="sm">
                    {c.starred ? "★ Starred" : "☆ Star"}
                  </Button>
                </form>
              </Card>
            ))}
          </div>
        )}
      </Dialog>

      {/* Accept Team Offer Dialog (with opt-in 1:1 checkbox!) */}
      <Dialog
        open={Boolean(acceptingOffer)}
        onClose={() => setAcceptingOffer(null)}
        title="Accept Team Coaching Offer"
        size="sm"
      >
        {acceptingOffer && (
          <AcceptTeamOfferFormBody
            key={acceptingOffer.id}
            offer={acceptingOffer}
            teamName={teamName}
            onClose={() => setAcceptingOffer(null)}
          />
        )}
      </Dialog>
    </div>
  );
}
