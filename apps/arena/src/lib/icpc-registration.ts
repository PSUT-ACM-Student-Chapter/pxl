// Pure rules, format helpers, and zero-mapping form templates for unified ICPC
// contest formats (`team` | `solo` | `both`) and Arena Form registration (#628).

import { allQuestions, extractStudentIdFromEmail, type FormSchema } from "./form-schema";
import {
  suggestFormImportMapping,
  type FormImportFieldHint,
  type FormImportMapping,
  type ImportedTeamDraft,
} from "./icpc-rules";

export type IcpcParticipantMode = "team" | "solo" | "both";
export type IcpcRegistrationMode = "staff_managed" | "self_register";

export function normalizeParticipantMode(raw: unknown): IcpcParticipantMode {
  if (raw === "solo" || raw === "both") return raw;
  return "team";
}

export function normalizeRegistrationMode(raw: unknown): IcpcRegistrationMode {
  return raw === "self_register" ? "self_register" : "staff_managed";
}

export function formatParticipantModeLabel(mode: IcpcParticipantMode): string {
  if (mode === "solo") return "Solo";
  if (mode === "both") return "Team & Solo";
  return "Team";
}

export function supportsSoloSelfRegister(
  participantMode: IcpcParticipantMode,
  registrationMode: IcpcRegistrationMode,
  hasLinkedForm: boolean,
): boolean {
  if (registrationMode !== "self_register") return false;
  if (participantMode === "both") return true;
  // Open Solo defaults to 1-click self-register unless the organizer explicitly linked a Solo form.
  return participantMode === "solo" && !hasLinkedForm;
}

/**
 * Check whether an extracted form/team draft matches the contest's participant format:
 * - `solo`: only single-member entries
 * - `team`: only multi-member teams (2+ members) so "Solo (Looking for a team)" responses
 *   stay in Team Finder until locked into a real team
 * - `both`: both solo entries and multi-member teams
 */
export function isDraftAllowedForParticipantMode(
  draft: Pick<ImportedTeamDraft, "members">,
  participantMode: IcpcParticipantMode,
): boolean {
  if (participantMode === "solo") return draft.members.length <= 1;
  if (participantMode === "team") return draft.members.length >= 2;
  return true;
}

/**
 * Filter out drafts where any member already exists in `existingMembers` (or an earlier
 * accepted draft in the same batch) by `userId`, `studentId` (explicit or email-derived),
 * or normalized `email`. Prevents duplicate solo+team and multi-team registrations.
 */
export function filterDuplicateMemberDrafts(
  drafts: ImportedTeamDraft[],
  existingMembers: Array<{ userId: string | null; studentId: string | null; email: string | null }>,
): { safeDrafts: ImportedTeamDraft[]; skippedDuplicateMembers: number } {
  const registeredUserIds = new Set(existingMembers.map((m) => m.userId).filter((x): x is string => Boolean(x)));
  const registeredStudentIds = new Set(
    existingMembers
      .map((m) => m.studentId?.trim() || extractStudentIdFromEmail(m.email ?? null))
      .filter((x): x is string => Boolean(x)),
  );
  const registeredEmails = new Set(
    existingMembers.map((m) => m.email?.trim().toLowerCase()).filter((x): x is string => Boolean(x)),
  );

  const safeDrafts: ImportedTeamDraft[] = [];
  let skippedDuplicateMembers = 0;

  for (const draft of drafts) {
    const hasConflict = draft.members.some((m) => {
      if (m.userId && registeredUserIds.has(m.userId)) return true;
      const sid = m.studentId?.trim() || extractStudentIdFromEmail(m.email ?? null);
      if (sid && registeredStudentIds.has(sid)) return true;
      const email = m.email?.trim().toLowerCase();
      if (email && registeredEmails.has(email)) return true;
      return false;
    });
    if (hasConflict) {
      skippedDuplicateMembers += 1;
      continue;
    }
    safeDrafts.push(draft);
    for (const m of draft.members) {
      if (m.userId) registeredUserIds.add(m.userId);
      const sid = m.studentId?.trim() || extractStudentIdFromEmail(m.email ?? null);
      if (sid) registeredStudentIds.add(sid);
      const email = m.email?.trim().toLowerCase();
      if (email) registeredEmails.add(email);
    }
  }
  return { safeDrafts, skippedDuplicateMembers };
}

export function evaluateParticipantModeChange(input: {
  currentMode: IcpcParticipantMode;
  nextMode: IcpcParticipantMode;
  contestStatus: string;
  totalTeams: number;
  soloTeamCount: number;
  multiMemberTeamCount: number;
  submissionCount: number;
}): { ok: true } | { ok: false; reason: string } {
  if (input.currentMode === input.nextMode) return { ok: true };
  if (input.contestStatus !== "draft" && input.contestStatus !== "scheduled") {
    return {
      ok: false,
      reason: "Contest format can only be changed while the contest is Draft or Scheduled.",
    };
  }
  if (input.submissionCount > 0) {
    return {
      ok: false,
      reason: "Contest format cannot be changed after submissions exist.",
    };
  }
  // Widening Team or Solo -> Both is always safe before the contest starts.
  if (input.nextMode === "both") return { ok: true };
  if (input.totalTeams === 0) return { ok: true };

  if (input.nextMode === "solo" && input.multiMemberTeamCount > 0) {
    return {
      ok: false,
      reason: `Cannot switch to Solo only while ${input.multiMemberTeamCount} multi-member team${input.multiMemberTeamCount === 1 ? " is" : "s are"} registered.`,
    };
  }
  if (input.nextMode === "team" && input.soloTeamCount > 0) {
    return {
      ok: false,
      reason: `Cannot switch to Team only while ${input.soloTeamCount} solo contestant${input.soloTeamCount === 1 ? " is" : "s are"} registered.`,
    };
  }
  return { ok: true };
}

export function extractFormFieldsFromSchema(schema: unknown): FormImportFieldHint[] {
  if (!schema || typeof schema !== "object") return [];
  const obj = schema as { sections?: unknown; fields?: unknown };
  if (Array.isArray(obj.sections)) {
    const typed = schema as FormSchema;
    const blockTitles = new Map<string, string>();
    for (const sec of typed.sections) {
      for (const blk of sec.blocks ?? []) {
        if (blk.title?.trim()) blockTitles.set(blk.id, blk.title.trim());
      }
    }
    return allQuestions(typed).map((q) => {
      const baseLabel = q.label || q.id;
      const blockTitle = q.blockId ? blockTitles.get(q.blockId) : undefined;
      return {
        id: q.id,
        label: blockTitle ? `${blockTitle} · ${baseLabel}` : baseLabel,
        type: q.type,
        prefill: q.prefill,
      };
    });
  }
  if (Array.isArray(obj.fields)) {
    return obj.fields
      .filter((f): f is { id: string; label?: string; title?: string } =>
        Boolean(f && typeof f === "object" && typeof (f as { id?: unknown }).id === "string"),
      )
      .map((f) => ({ id: f.id, label: f.label || f.title || f.id }));
  }
  return [];
}

/**
 * Resolve zero-mapping form import fields from any Arena Form schema.
 * Handles both full Team/Mixed registration forms and minimal 1-button Solo forms.
 */
export function resolveContestRegistrationMapping(schema: FormSchema): FormImportMapping {
  const fields = extractFormFieldsFromSchema(schema);
  const suggested = suggestFormImportMapping(fields);

  const memberNameFieldIds = suggested.memberNameFieldIds.filter(Boolean);

  // Minimal Solo forms have no "Team Name" question — fall back to Member 1's name field
  // (or respondentName inside extractTeamsFromFormResponses).
  const teamNameFieldId =
    suggested.teamNameFieldId ||
    memberNameFieldIds[0] ||
    fields.find((f) => f.type === "short_text")?.id ||
    "";

  return {
    teamNameFieldId,
    affiliationFieldId: suggested.affiliationFieldId || undefined,
    categoryFieldId: suggested.categoryFieldId || undefined,
    memberNameFieldIds: suggested.memberNameFieldIds,
    memberStudentIdFieldIds: suggested.memberStudentIdFieldIds,
    memberEmailFieldIds: suggested.memberEmailFieldIds,
  };
}

/**
 * Build a clean, pre-mapped Arena Form template for 1-click creation from Contest Setup / Studio.
 * Uses the exact standard field IDs (`q_name`, `q_sid`, `q_mode`, `q_tname`, `q_m2_*`, `q_m3_*`)
 * so `FormRunner` Arena Team prefill, Team Finder, and zero-mapping roster sync work immediately.
 */
export function buildIcpcRegistrationFormTemplate(input: {
  contestTitle: string;
  contestSlug: string;
  startsAtIso: string;
  participantMode: IcpcParticipantMode;
}): {
  title: string;
  description: string;
  confirmationMessage: string;
  schema: FormSchema;
} {
  const cleanTitle = input.contestTitle.trim() || "ICPC Contest";
  const hubPath = `/icpc/${encodeURIComponent(input.contestSlug)}`;

  const startsAtLocal = (() => {
    const parsed = new Date(input.startsAtIso);
    if (Number.isNaN(parsed.getTime())) return undefined;
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Amman",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(parsed);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const hh = get("hour") === "24" ? "00" : get("hour");
    return `${get("year")}-${get("month")}-${get("day")}T${hh}:${get("minute")}`;
  })();

  if (input.participantMode === "solo") {
    return {
      title: `${cleanTitle} — Registration`,
      description: `Confirm your spot for ${cleanTitle}. Your Arena profile details are pre-filled automatically.`,
      confirmationMessage: `You're registered for ${cleanTitle}! Head back to the contest hub (${hubPath}) when it starts.`,
      schema: {
        version: 1,
        allowEdit: true,
        showBanner: false,
        eventDetails: {
          enabled: true,
          startsAt: startsAtLocal,
          showTime: true,
          mode: "in_person",
          location: "",
        },
        sections: [
          {
            id: "sec_solo",
            title: "",
            description: "",
            afterAction: "submit",
            blocks: [{ id: "blk_me", title: "Your Info" }],
            questions: [
              {
                id: "q_name",
                type: "short_text",
                label: "Full Name",
                required: true,
                prefill: "full_name",
                blockId: "blk_me",
              },
              {
                id: "q_sid",
                type: "short_text",
                label: "Your Student ID",
                required: true,
                placeholder: "e.g. 20241012",
                prefill: "student_id",
                digitsOnly: true,
                minLength: 8,
                maxLength: 8,
                uniqueAcrossResponses: true,
                blockId: "blk_me",
              },
            ],
          },
        ],
      },
    };
  }

  const isMixed = input.participantMode === "both";
  const soloOptionLabel = isMixed ? "Solo (Competing Solo)" : "Solo (Looking for a team)";
  return {
    title: `${cleanTitle} — Registration`,
    description: isMixed
      ? `Register for ${cleanTitle} as a team (2–3 members) or solo contestant. Use Arena Team prefill or Team Finder if you need teammates.`
      : `Register your team for ${cleanTitle}. Pick an existing Arena Team for 1-click prefill, or register solo / as a pair to match via Team Finder.`,
    confirmationMessage: `You're registered for ${cleanTitle}! Your roster syncs automatically to the contest hub (${hubPath}).`,
    schema: {
      version: 1,
      allowEdit: true,
      showBanner: false,
      teamFinder: { enabled: true, teamSize: 3 },
      eventDetails: {
        enabled: true,
        startsAt: startsAtLocal,
        showTime: true,
        mode: "in_person",
        location: "",
      },
      sections: [
        {
          id: "sec_main",
          title: "",
          description: "",
          afterAction: "submit",
          blocks: [
            { id: "blk_me", title: "Your Info" },
            {
              id: "blk_m2",
              title: "Team Member 2",
              visibilityRule: { questionId: "q_mode", operator: "not_equals", value: soloOptionLabel },
            },
            {
              id: "blk_m3",
              title: "Team Member 3",
              description: "Only needed for a full 3-member team.",
              visibilityRule: { questionId: "q_mode", operator: "equals", value: "Full Team (3 members)" },
            },
          ],
          questions: [
            {
              id: "q_name",
              type: "short_text",
              label: "Full Name",
              required: true,
              prefill: "full_name",
              blockId: "blk_me",
            },
            {
              id: "q_sid",
              type: "short_text",
              label: "Your Student ID",
              required: true,
              placeholder: "e.g. 20241012",
              prefill: "student_id",
              digitsOnly: true,
              minLength: 8,
              maxLength: 8,
              uniqueAcrossResponses: true,
              blockId: "blk_me",
            },
            {
              id: "q_mode",
              type: "single_choice",
              label: "How would you like to register?",
              required: true,
              options: [
                { id: "opt_solo", label: soloOptionLabel },
                { id: "opt_pair", label: "Team of 2 (Looking for a 3rd)" },
                { id: "opt_team", label: "Full Team (3 members)" },
              ],
            },
            {
              id: "q_tname",
              type: "short_text",
              label: "Team Name",
              required: true,
              uniqueAcrossResponses: true,
              visibilityRule: { questionId: "q_mode", operator: "not_equals", value: soloOptionLabel },
            },
            { id: "q_m2_name", type: "short_text", label: "Full Name", required: true, blockId: "blk_m2" },
            {
              id: "q_m2_sid",
              type: "short_text",
              label: "Student ID",
              required: true,
              placeholder: "e.g. 20241012",
              digitsOnly: true,
              minLength: 8,
              maxLength: 8,
              uniqueAcrossResponses: true,
              blockId: "blk_m2",
            },
            { id: "q_m3_name", type: "short_text", label: "Full Name", required: true, blockId: "blk_m3" },
            {
              id: "q_m3_sid",
              type: "short_text",
              label: "Student ID",
              required: true,
              placeholder: "e.g. 20241012",
              digitsOnly: true,
              minLength: 8,
              maxLength: 8,
              uniqueAcrossResponses: true,
              blockId: "blk_m3",
            },
          ],
        },
      ],
    },
  };
}
