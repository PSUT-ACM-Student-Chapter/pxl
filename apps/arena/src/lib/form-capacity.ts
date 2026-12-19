import { resolveTeamPolicy, type FormSchema, type FormStatus } from "./form-schema";

// Pure capacity rules for forms: response/team limits, participant/user headcount
// limits, strict vs. soft boundary overflow, edit-delta validation, and
// open↔full transition notices. Shared by server actions, pages, reminders, and unit tests.

export type FullReason = "responses" | "users" | "both";

export type AcceptingState =
  | { open: true }
  | { open: false; reason: "draft" | "closed" | "expired" }
  | { open: false; reason: "full"; fullBy: FullReason };

export type FormCapacityConfig = {
  status: FormStatus;
  closesAt: Date | null;
  maxResponses: number | null;
  maxUsers?: number | null;
  allowUserCapOverflow?: boolean | null;
  schema?: Pick<FormSchema, "teamFinder"> | null;
};

export type FormCapacityCounts = {
  responseCount: number;
  userCount: number;
};

/**
 * Smallest valid party size a new respondent can submit on this form.
 * Returns > 1 only when Team Finder is enabled, solo isn't allowed to compete,
 * and solo search is disabled (e.g. pairs-only or trios-only forms).
 */
export function minFormPartySize(schema?: Pick<FormSchema, "teamFinder"> | null): number {
  if (!schema?.teamFinder?.enabled) return 1;
  const policy = resolveTeamPolicy(schema.teamFinder);
  if (policy.soloAllowedToCompete || policy.allowSoloSearch) return 1;
  if (policy.pairAllowedToCompete || policy.allowPairSearch) return 2;
  return Math.min(...policy.allowedSizes);
}

/**
 * Evaluate whether a form is currently accepting new submissions given its status,
 * deadline, response cap, and participant/user headcount cap.
 */
export function evaluateFormAcceptingState(
  form: FormCapacityConfig,
  counts: number | FormCapacityCounts,
  now = new Date(),
): AcceptingState {
  if (form.status === "draft") return { open: false, reason: "draft" };
  if (form.status === "closed") return { open: false, reason: "closed" };
  if (form.closesAt && form.closesAt <= now) return { open: false, reason: "expired" };

  const responseCount = typeof counts === "number" ? counts : counts.responseCount;
  const userCount = typeof counts === "number" ? counts : counts.userCount;

  const responsesFull = form.maxResponses != null && responseCount >= form.maxResponses;
  let usersFull = false;
  if (form.maxUsers != null) {
    const remainingUsers = form.maxUsers - userCount;
    if (remainingUsers <= 0) {
      usersFull = true;
    } else if (!form.allowUserCapOverflow) {
      const minParty = minFormPartySize(form.schema);
      if (remainingUsers < minParty) {
        usersFull = true;
      }
    }
  }

  if (responsesFull && usersFull) return { open: false, reason: "full", fullBy: "both" };
  if (responsesFull) return { open: false, reason: "full", fullBy: "responses" };
  if (usersFull) return { open: false, reason: "full", fullBy: "users" };
  return { open: true };
}

export function fullStateMessage(fullBy?: FullReason): string {
  if (fullBy === "users") return "This form has reached its maximum number of participants.";
  if (fullBy === "both") return "This form has reached its maximum capacity.";
  return "This form has reached its maximum number of responses.";
}

export type SubmissionCapacityCheck =
  | { ok: true }
  | { ok: false; error: string };

/**
 * Validate whether a specific submission (new or edited) fits within the form's
 * status, deadline, response cap, and user/participant cap.
 */
export function checkSubmissionCapacity(
  form: FormCapacityConfig,
  counts: FormCapacityCounts,
  submission: {
    incomingPartySize: number;
    isEdit?: boolean;
    oldPartySize?: number;
    isLockedFirstSubmit?: boolean;
  },
  now = new Date(),
): SubmissionCapacityCheck {
  const { incomingPartySize, isEdit = false, oldPartySize = 0, isLockedFirstSubmit = false } = submission;

  // Always check status & deadline first (even for edits and locked members).
  if (form.status === "draft" || form.status === "closed") {
    return { ok: false, error: "This form is no longer accepting responses." };
  }
  if (form.closesAt && form.closesAt <= now) {
    return { ok: false, error: "The deadline for this form has passed." };
  }

  // Committee-assigned team members already have a reserved spot.
  if (isLockedFirstSubmit) return { ok: true };

  if (isEdit) {
    // Editing an existing response never consumes an extra response slot.
    // For maxUsers, check the net delta only when growing the party size.
    const delta = incomingPartySize - oldPartySize;
    if (delta <= 0 || form.maxUsers == null) return { ok: true };

    if (!form.allowUserCapOverflow) {
      if (counts.userCount + delta > form.maxUsers) {
        const seatsLeft = Math.max(0, form.maxUsers - counts.userCount);
        if (seatsLeft === 0) {
          return {
            ok: false,
            error: "This form has reached its maximum number of participants, so you can't add more team members.",
          };
        }
        return {
          ok: false,
          error: `Cannot add ${delta} more participant${delta === 1 ? "" : "s"} — only ${seatsLeft} participant spot${seatsLeft === 1 ? "" : "s"} remaining.`,
        };
      }
      return { ok: true };
    }

    // Soft overflow mode: allow growing only while the form hasn't already hit maxUsers.
    if (counts.userCount >= form.maxUsers) {
      return {
        ok: false,
        error: "This form has reached its maximum number of participants, so you can't add more team members.",
      };
    }
    return { ok: true };
  }

  // New submission: check general accepting state (responsesFull / usersFull).
  const state = evaluateFormAcceptingState(form, counts, now);
  if (!state.open) {
    if (state.reason === "full") {
      return { ok: false, error: fullStateMessage(state.fullBy) };
    }
    return { ok: false, error: "This form is no longer accepting responses." };
  }

  // Strict boundary check: incoming party must fit in remaining participant spots.
  if (form.maxUsers != null && !form.allowUserCapOverflow) {
    if (counts.userCount + incomingPartySize > form.maxUsers) {
      const seatsLeft = Math.max(0, form.maxUsers - counts.userCount);
      return {
        ok: false,
        error: `Only ${seatsLeft} participant spot${seatsLeft === 1 ? "" : "s"} remaining, but your submission includes ${incomingPartySize} participant${incomingPartySize === 1 ? "" : "s"}.`,
      };
    }
  }

  return { ok: true };
}

export type RemainingCapacityInfo = {
  responseSpotsLeft: number | null;
  userSpotsLeft: number | null;
  /** Short human-readable summary for badges/cards, or null if uncapped. */
  badgeLabel: string | null;
  /** Tightest remaining spot count for deadline nudges, or null if uncapped. */
  nudgeSpotsLeft: number | null;
};

export function remainingCapacityInfo(
  form: Pick<FormCapacityConfig, "maxResponses" | "maxUsers">,
  counts: FormCapacityCounts,
): RemainingCapacityInfo {
  const responseSpotsLeft = form.maxResponses != null ? Math.max(0, form.maxResponses - counts.responseCount) : null;
  const userSpotsLeft = form.maxUsers != null ? Math.max(0, form.maxUsers - counts.userCount) : null;

  let badgeLabel: string | null = null;
  if (responseSpotsLeft != null && userSpotsLeft != null) {
    badgeLabel = `${userSpotsLeft} participant spot${userSpotsLeft === 1 ? "" : "s"} · ${responseSpotsLeft} response${responseSpotsLeft === 1 ? "" : "s"} left`;
  } else if (userSpotsLeft != null) {
    badgeLabel = `${userSpotsLeft} of ${form.maxUsers} participant spot${form.maxUsers === 1 ? "" : "s"} left`;
  } else if (responseSpotsLeft != null) {
    badgeLabel = `${responseSpotsLeft} of ${form.maxResponses} spot${form.maxResponses === 1 ? "" : "s"} left`;
  }

  const nudgeSpotsLeft =
    responseSpotsLeft != null && userSpotsLeft != null
      ? Math.min(responseSpotsLeft, userSpotsLeft)
      : (userSpotsLeft ?? responseSpotsLeft);

  return { responseSpotsLeft, userSpotsLeft, badgeLabel, nudgeSpotsLeft };
}

export type CapacityTransition = "became_full" | "reopened";
export type CapacityTransitionTrigger =
  | "submission"
  | "edit"
  | "delete_own"
  | "delete_manager"
  | "attendance_decline"
  | "attendance_restore";

export function detectCapacityTransition(
  before: AcceptingState,
  after: AcceptingState,
): CapacityTransition | null {
  if (before.open && !after.open && after.reason === "full") return "became_full";
  if (!before.open && before.reason === "full" && after.open) return "reopened";
  return null;
}

export function buildCapacityTransitionNotice(input: {
  transition: CapacityTransition;
  trigger: CapacityTransitionTrigger;
  formTitle: string;
  maxResponses: number | null;
  maxUsers: number | null;
  afterCounts: FormCapacityCounts;
  fullBy?: FullReason;
}): { title: string; body: string } {
  const { transition, trigger, formTitle, maxResponses, maxUsers, afterCounts, fullBy } = input;
  const respPart = `${afterCounts.responseCount}${maxResponses != null ? `/${maxResponses}` : ""} response${afterCounts.responseCount === 1 ? "" : "s"}`;
  const userPart = `${afterCounts.userCount}${maxUsers != null ? `/${maxUsers}` : ""} participant${afterCounts.userCount === 1 ? "" : "s"}`;

  if (transition === "became_full") {
    const capDesc =
      fullBy === "both"
        ? "its response and participant limits"
        : fullBy === "users"
          ? "its participant limit"
          : "its response limit";
    const prefix =
      trigger === "attendance_restore"
        ? `A previously declined entry was restored on "${formTitle}", reaching ${capDesc}`
        : `"${formTitle}" reached ${capDesc}`;
    return {
      title: `Form Full: ${formTitle}`,
      body: `${prefix} (${userPart}, ${respPart}) and is now closed to new submissions.`,
    };
  }

  const reasonText =
    trigger === "delete_own"
      ? "A student deleted their response"
      : trigger === "delete_manager"
        ? "A response was removed"
        : trigger === "attendance_decline"
          ? "A team or participant declined attendance"
          : "A response was edited with fewer participants";

  return {
    title: `Form Reopened: ${formTitle}`,
    body: `${reasonText} on "${formTitle}", freeing up space (${userPart}, ${respPart}). The form is now accepting new submissions again.`,
  };
}
