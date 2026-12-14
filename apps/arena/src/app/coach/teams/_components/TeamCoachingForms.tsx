"use client";

import { useActionState, useState } from "react";
import { FormResult } from "@/components/Flash";
import {
  addTeamAssignmentAction,
  addTeamGoalAction,
  addTeamNoteAction,
  assignTeamCoachAction,
  createTeamCoachingIdeRoomAction,
  type TeamCoachingActionState,
} from "../actions";

const LABEL_CLS = "block font-pixel text-[9px] uppercase tracking-wide text-title";

export function AssignTeamCoachForm({
  teams,
  coaches,
}: {
  teams: { id: string; name: string; contestLabel: string | null }[];
  coaches: { id: string; name: string; cfHandle: string | null }[];
}) {
  const [state, action, pending] = useActionState<TeamCoachingActionState, FormData>(
    assignTeamCoachAction,
    undefined,
  );
  return (
    <form action={action} className="space-y-3">
      <FormResult state={state} />
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="tc-team" className={LABEL_CLS}>
            Team *
          </label>
          <select id="tc-team" name="teamId" required className="field mt-1.5 text-sm">
            <option value="">Select a team...</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.contestLabel ? ` (${t.contestLabel})` : ""}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="tc-coach" className={LABEL_CLS}>
            Team Coach *
          </label>
          <select id="tc-coach" name="coachId" required className="field mt-1.5 text-sm">
            <option value="">Select a coach...</option>
            {coaches.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.cfHandle ? ` (@${c.cfHandle})` : ""}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-term text-base text-ink/75">
          Only members with the <code className="font-mono text-xs">team_coaching.coach</code> capability (or Admins) appear here.
        </p>
        <button type="submit" disabled={pending || teams.length === 0 || coaches.length === 0} className="btn !px-4 !py-2 !text-[10px]">
          {pending ? "ASSIGNING..." : "+ ASSIGN COACH"}
        </button>
      </div>
    </form>
  );
}

export function AddTeamAssignmentForm({ teamId }: { teamId: string }) {
  const [state, action, pending] = useActionState<TeamCoachingActionState, FormData>(
    addTeamAssignmentAction,
    undefined,
  );
  const [kind, setKind] = useState<"problem" | "gym" | "link">("problem");

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="teamId" value={teamId} />
      <FormResult state={state} />
      <div className="grid items-end gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor="tca-kind" className={LABEL_CLS}>
            Type
          </label>
          <select
            id="tca-kind"
            name="kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as "problem" | "gym" | "link")}
            className="field mt-1.5 text-sm"
          >
            <option value="problem">CF Problem (auto-tracked)</option>
            <option value="gym">Virtual / Gym Contest</option>
            <option value="link">Study Link / Task</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="tca-ref" className={LABEL_CLS}>
            {kind === "problem" ? "CF Problem Key or URL *" : "URL (optional)"}
          </label>
          <input
            id="tca-ref"
            name="problemOrUrl"
            required={kind === "problem"}
            placeholder={
              kind === "problem"
                ? "e.g. 1950E, 104128A, or https://codeforces.com/..."
                : "https://codeforces.com/gym/..."
            }
            className="field mt-1.5 text-sm"
          />
        </div>
      </div>

      <div className="grid items-end gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label htmlFor="tca-title" className={LABEL_CLS}>
            {kind === "problem" ? "Label (optional — defaults to CF key)" : "Title *"}
          </label>
          <input
            id="tca-title"
            name="title"
            required={kind !== "problem"}
            maxLength={120}
            placeholder={
              kind === "problem"
                ? "e.g. DP on Trees warmup"
                : kind === "gym"
                  ? "e.g. NERC 2024 Virtual + Upsolve A-F"
                  : "e.g. Review Segment Tree Lazy notes"
            }
            className="field mt-1.5 text-sm"
          />
        </div>
        <div>
          <label htmlFor="tca-due" className={LABEL_CLS}>
            Due Date (optional)
          </label>
          <input id="tca-due" name="dueDate" type="date" className="field mt-1.5 text-sm" />
        </div>
      </div>

      <div>
        <label htmlFor="tca-note" className={LABEL_CLS}>
          Coach Note (optional)
        </label>
        <input
          id="tca-note"
          name="note"
          maxLength={400}
          placeholder="e.g. Split A-C first, then pair on D in the shared IDE room"
          className="field mt-1.5 text-sm"
        />
      </div>

      <button type="submit" disabled={pending} className="btn !px-4 !py-2 !text-[10px]">
        {pending ? "ADDING..." : "+ ADD TO PRACTICE SET"}
      </button>
    </form>
  );
}

export function AddTeamGoalForm({ teamId }: { teamId: string }) {
  const [state, action, pending] = useActionState<TeamCoachingActionState, FormData>(
    addTeamGoalAction,
    undefined,
  );
  return (
    <form action={action} className="space-y-2.5">
      <input type="hidden" name="teamId" value={teamId} />
      <FormResult state={state} />
      <div className="flex flex-wrap items-stretch gap-2">
        <input
          name="title"
          required
          minLength={2}
          maxLength={160}
          placeholder="New team goal (e.g. Complete 3 ICPC virtuals before PCPC)..."
          className="field min-w-44 flex-1 text-sm"
        />
        <input name="dueDate" type="date" aria-label="Due date" className="field w-full text-sm sm:w-40" />
        <button type="submit" disabled={pending} className="btn shrink-0 !px-4 !py-2 !text-[10px]">
          {pending ? "ADDING..." : "+ ADD GOAL"}
        </button>
      </div>
    </form>
  );
}

export function AddTeamNoteForm({
  teamId,
  visibility,
}: {
  teamId: string;
  visibility: "shared" | "coach_only";
}) {
  const [state, action, pending] = useActionState<TeamCoachingActionState, FormData>(
    addTeamNoteAction,
    undefined,
  );
  return (
    <form action={action} className="space-y-2.5">
      <input type="hidden" name="teamId" value={teamId} />
      <input type="hidden" name="visibility" value={visibility} />
      <FormResult state={state} />
      <textarea
        name="body"
        required
        minLength={2}
        maxLength={1200}
        rows={3}
        placeholder={
          visibility === "shared"
            ? "Write session feedback visible to all team members (sends notification)..."
            : "Write a private coach note (visible only to coaches & team coaching managers)..."
        }
        className="field text-sm"
      />
      <button type="submit" disabled={pending} className="btn !px-4 !py-2 !text-[10px]">
        {pending
          ? "SAVING..."
          : visibility === "shared"
            ? "POST SHARED FEEDBACK"
            : "SAVE PRIVATE NOTE"}
      </button>
    </form>
  );
}

export function CreateTeamCoachingRoomForm({ teamId }: { teamId: string }) {
  const [state, action, pending] = useActionState<TeamCoachingActionState, FormData>(
    createTeamCoachingIdeRoomAction,
    undefined,
  );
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
          placeholder="New practice room (e.g. Coaching Session #1, Gym 104128)"
          className="field min-w-48 flex-1 text-sm"
        />
        <button type="submit" disabled={pending} className="btn shrink-0 !px-4 !py-2 !text-[10px]">
          {pending ? "CREATING..." : "+ NEW IDE ROOM"}
        </button>
      </div>
    </form>
  );
}
