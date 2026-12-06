// Pure smart reminder message generators and automation rule metadata.
// Zero DB or server-only imports so both client UIs and unit tests can import it.

export const REMINDER_KINDS = {
  coach_block_unsolved: {
    label: "Unfinished block problems",
    role: "coach" as const,
    defaultCooldownHours: 48,
    defaultThreshold: 3,
    thresholdLabel: "Days before block ends",
    hint: "Nudges your trainee when a training block is ending soon and still has unsolved problems.",
  },
  coach_inactive: {
    label: "Inactivity nudge",
    role: "coach" as const,
    defaultCooldownHours: 72,
    defaultThreshold: 5,
    thresholdLabel: "Days without a solve",
    hint: "Sends a friendly check-in if your trainee hasn't solved any problem in N days.",
  },
  track_lecture_incomplete: {
    label: "Unfinished lecture problems",
    role: "trainer" as const,
    defaultCooldownHours: 72,
    defaultThreshold: 2,
    thresholdLabel: "Days after lecture published",
    hint: "Reminds enrolled students who haven't finished the latest published lecture's problem set.",
  },
  tournament_unregistered: {
    label: "Tournament registration reminder",
    role: "admin" as const,
    defaultCooldownHours: 24,
    defaultThreshold: 24,
    thresholdLabel: "Hours before registration closes",
    hint: "Reminds eligible members who haven't registered yet before registration closes.",
  },
  hiit_streak_risk: {
    label: "HIIT streak protection",
    role: "admin" as const,
    defaultCooldownHours: 20,
    defaultThreshold: 1,
    thresholdLabel: "Minimum streak (days)",
    hint: "Nudges active HIIT participants who solved yesterday but haven't solved today's question yet.",
  },
  form_deadline_nudge: {
    label: "Form deadline nudge",
    role: "admin" as const,
    defaultCooldownHours: 12,
    defaultThreshold: 24,
    thresholdLabel: "Hours before form closes",
    hint: "Smartly nudges members who haven't submitted a form yet as its deadline approaches.",
  },
} as const;

export type ReminderKind = keyof typeof REMINDER_KINDS;

export function isReminderKind(v: unknown): v is ReminderKind {
  return typeof v === "string" && v in REMINDER_KINDS;
}

/** Anti-spam caps for actor-triggered (non-critical) notifications. */
export const SENDER_RATE_LIMIT = {
  windowMinutes: 60,
  /** Max notifications one actor can send to the same recipient in the same category per window. */
  maxPerRecipientPerCategory: 3,
} as const;

function appendNote(body: string, customNote?: string | null): string {
  const note = (customNote ?? "").trim();
  return note ? `${body}\n\nNote: ${note}` : body;
}

export function buildBlockUnsolvedMessage(input: {
  blockName: string;
  remaining: number;
  total: number;
  daysLeft: number;
  coachHandle: string;
  customNote?: string | null;
}): { title: string; body: string } {
  const { blockName, remaining, total, daysLeft, coachHandle, customNote } = input;
  const done = Math.max(0, total - remaining);
  const probWord = remaining === 1 ? "problem" : "problems";

  if (remaining === 1) {
    return {
      title: `1 problem away from 100% on "${blockName}"!`,
      body: appendNote(
        `You've already solved ${done}/${total} in "${blockName}" with ${coachHandle}. Knock out the last one${daysLeft <= 1 ? " before tomorrow" : ` (${daysLeft}d left)`}!`,
        customNote,
      ),
    };
  }
  if (daysLeft <= 1) {
    return {
      title: `Final stretch: ${remaining} ${probWord} left in "${blockName}"`,
      body: appendNote(
        `"${blockName}" wraps up ${daysLeft === 0 ? "today" : "tomorrow"}! You're at ${done}/${total} — see how many of the remaining ${remaining} you can crack.`,
        customNote,
      ),
    };
  }
  return {
    title: `${daysLeft} days left in "${blockName}" · ${remaining} ${probWord} to go`,
    body: appendNote(
      `Progress check with ${coachHandle}: ${done}/${total} solved so far. Tackle one today to stay ahead of the deadline.`,
      customNote,
    ),
  };
}

export function buildCoachInactiveMessage(input: {
  daysSinceSolve: number;
  coachHandle: string;
  customNote?: string | null;
}): { title: string; body: string } {
  const { daysSinceSolve, coachHandle, customNote } = input;
  return {
    title: `Quick check-in from ${coachHandle} · ${daysSinceSolve}d since your last solve`,
    body: appendNote(
      `It's been ${daysSinceSolve} days since your last Codeforces solve. Start with an easy warm-up from your coaching plan to get the momentum rolling again!`,
      customNote,
    ),
  };
}

export function buildTrackLectureIncompleteMessage(input: {
  trackName: string;
  lectureTitle: string;
  solved: number;
  total: number;
  customNote?: string | null;
}): { title: string; body: string } {
  const { trackName, lectureTitle, solved, total, customNote } = input;
  const remaining = Math.max(1, total - solved);
  const probWord = remaining === 1 ? "problem" : "problems";

  if (solved === 0) {
    return {
      title: `${trackName} · Ready to start "${lectureTitle}"?`,
      body: appendNote(
        `${total} curated ${total === 1 ? "problem is" : "problems are"} waiting in "${lectureTitle}". Even solving the first one builds momentum before the next session!`,
        customNote,
      ),
    };
  }
  if (remaining === 1) {
    return {
      title: `${trackName} · Just 1 problem left in "${lectureTitle}"!`,
      body: appendNote(
        `You're at ${solved}/${total} on "${lectureTitle}" — finish the final problem for a full clear!`,
        customNote,
      ),
    };
  }
  return {
    title: `${trackName} · ${solved}/${total} done on "${lectureTitle}"`,
    body: appendNote(
      `Only ${remaining} ${probWord} left to wrap up "${lectureTitle}". Jump back in and finish the sheet!`,
      customNote,
    ),
  };
}

export function buildTournamentUnregisteredMessage(input: {
  title: string;
  hoursLeft: number;
  registeredCount: number;
  maxPlayers: number;
  customNote?: string | null;
}): { title: string; body: string } {
  const { title, hoursLeft, registeredCount, maxPlayers, customNote } = input;
  const spotsLeft = Math.max(0, maxPlayers - registeredCount);
  const urgency = hoursLeft <= 6 ? `Last call (${Math.max(1, Math.round(hoursLeft))}h left)` : `Closes in ${Math.round(hoursLeft)}h`;
  return {
    title: `${urgency}: Register for ${title}!`,
    body: appendNote(
      `${registeredCount}/${maxPlayers} players signed up${spotsLeft > 0 ? ` (${spotsLeft} spot${spotsLeft === 1 ? "" : "s"} left)` : ""}. Lock in your seed on PXL Arena before registration closes!`,
      customNote,
    ),
  };
}

export function buildHiitStreakRiskMessage(input: {
  editionName: string;
  dayNumber: number;
  dayTitle: string;
  streak: number;
  customNote?: string | null;
}): { title: string; body: string } {
  const { editionName, dayNumber, dayTitle, streak, customNote } = input;
  return {
    title: `Don't lose your ${streak}-day HIIT streak!`,
    body: appendNote(
      `${editionName} · Day ${dayNumber} ("${dayTitle}") is still unsolved. Crack it before Amman midnight to make it ${streak + 1} days in a row!`,
      customNote,
    ),
  };
}

export function buildFormDeadlineNudgeMessage(input: {
  title: string;
  hoursLeft: number;
  spotsLeft?: number | null;
  eventWhen?: string | null;
  eventLocation?: string | null;
  engagement?: "started" | "opened" | "unopened";
  category?: string;
  customNote?: string | null;
}): { title: string; body: string } {
  const { title, hoursLeft, spotsLeft, eventWhen, eventLocation, engagement = "unopened", category, customNote } = input;
  const rounded = Math.max(1, Math.round(hoursLeft));

  let heading: string;
  if (engagement === "started") {
    heading =
      hoursLeft <= 6
        ? `Finish your form (${rounded}h left): ${title}`
        : `You're partway through ${title} (${rounded}h left)`;
  } else if (engagement === "opened") {
    heading =
      hoursLeft <= 6
        ? `Last call (${rounded}h left): ${title}`
        : `Still thinking about ${title}? (${rounded}h left)`;
  } else {
    heading =
      hoursLeft <= 6
        ? `Last call (${rounded}h left): ${title}`
        : `Closes in ${rounded}h: ${title}`;
  }

  const bits: string[] = [];
  if (eventWhen) bits.push(`When: ${eventWhen}`);
  if (eventLocation) bits.push(`Where: ${eventLocation}`);
  if (spotsLeft != null && spotsLeft > 0) {
    bits.push(`${spotsLeft} spot${spotsLeft === 1 ? "" : "s"} left`);
  }

  const context = bits.length > 0 ? `${bits.join(" · ")}. ` : "";
  const teamHint =
    category === "contest" && engagement !== "unopened"
      ? " Looking for a team? You can register Solo and we'll pair you up!"
      : "";

  let callToAction: string;
  if (engagement === "started") {
    callToAction = `Your progress is saved — jump back in and submit before it closes.${teamHint}`;
  } else if (engagement === "opened") {
    callToAction = `You opened this form earlier — submit before the deadline.${teamHint}`;
  } else {
    callToAction =
      hoursLeft <= 6
        ? "Submit before the form closes!"
        : "Fill it out on PXL Arena before the deadline.";
  }

  return {
    title: heading,
    body: appendNote(`${context}${callToAction}`, customNote),
  };
}
