// Pure helpers, step catalog, validation, and external handover checklist for #650
// ("Start New Semester & Committee Handover" wizard in /admin).

import { semesterSlug } from "./track-input";

export type HandoverStepId = "archive" | "semester" | "roles" | "integrations" | "summary";

export type HandoverStepSpec = {
  readonly id: HandoverStepId;
  readonly number: number;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
};

export const HANDOVER_STEPS: readonly HandoverStepSpec[] = [
  {
    id: "archive",
    number: 1,
    label: "Archive Previous Semester",
    shortLabel: "Archive",
    subtitle: "Snapshot & verify the ending semester before rollover (zero data deletion)",
  },
  {
    id: "semester",
    number: 2,
    label: "Create New Semester",
    shortLabel: "New Semester",
    subtitle: "Set the semester name, first day, and trainer/head carry-over defaults",
  },
  {
    id: "roles",
    number: 3,
    label: "Assign Committee Roles",
    shortLabel: "Roles",
    subtitle: "Transition incoming officers via @pxl/policy without editing raw JSON",
  },
  {
    id: "integrations",
    number: 4,
    label: "Refresh Integrations",
    shortLabel: "Integrations",
    subtitle: "Run live health pings, verify Discord/email/workers, and refresh Codeforces sync",
  },
  {
    id: "summary",
    number: 5,
    label: "Summary & Handover Checklist",
    shortLabel: "Ready Check",
    subtitle: "Confirm completed actions and walk through HANDOVER.md external accounts",
  },
] as const;

export type ExternalChecklistItem = {
  readonly id: string;
  readonly service: string;
  readonly ownerNote: string;
  readonly action: string;
};

/** External services & safety steps from apps/arena/HANDOVER.md that live outside the Arena DB. */
export const HANDOVER_EXTERNAL_CHECKLIST: readonly ExternalChecklistItem[] = [
  {
    id: "backup",
    service: "Coolify Postgres Backup",
    ownerNote: "pxl-postgres → Backups",
    action: "Run 'Backup Now' and verify S3/R2 scheduled backups are succeeding before major changes.",
  },
  {
    id: "reviews",
    service: "Reviews Site (reviews.psutacm.com)",
    ownerNote: "/admin → Semesters archive",
    action: "Start the matching semester name in Reviews, untick outgoing trainers (history stays), and add new ones.",
  },
  {
    id: "github",
    service: "GitHub Org (PSUT-ACM-Student-Chapter)",
    ownerNote: "Org owners & Actions secrets",
    action: "Add incoming leads as org owners, remove leavers, and rotate shared tokens if any leaver held them.",
  },
  {
    id: "coolify",
    service: "VPS & Coolify (project pxl)",
    ownerNote: "Coolify admins & SSH keys",
    action: "Grant Coolify admin + SSH key access to 1–2 incoming leads, revoke old SSH keys, and update ADMIN_EMAILS.",
  },
  {
    id: "google",
    service: "Google Cloud OAuth Client",
    ownerNote: "GOOGLE_CLIENT_ID / SECRET",
    action: "Add incoming leads as Google Cloud project owners so OAuth consent & redirect URIs stay manageable.",
  },
  {
    id: "discord",
    service: "Discord Developer Portal & Channels",
    ownerNote: "PXL Bot & PXL Dev Bot",
    action: "Ensure incoming leads are in the Discord app team and verify track/announcement channel bindings.",
  },
  {
    id: "email_domain",
    service: "Resend & psutacm.com Domain (Porkbun)",
    ownerNote: "RESEND_API_KEY & DNS",
    action: "Confirm chapter account access for Resend and verify psutacm.com auto-renew is ON.",
  },
  {
    id: "announcement",
    service: "Welcome Announcement",
    ownerNote: "/admin → Club & Site → Announcement",
    action: "Post the new semester's welcome banner or broadcast to members once trainers are set.",
  },
] as const;

export const HANDOVER_DOC_URL =
  "https://github.com/PSUT-ACM-Student-Chapter/pxl/blob/main/apps/arena/HANDOVER.md";

/** Validate inputs for Step 2 (Create New Semester) purely before calling startSemester(). */
export function validateHandoverSemesterInput(input: {
  name: string;
  starts: string;
  confirm: string;
  existingSlugs: readonly string[];
}): { ok: true; name: string; slug: string; starts: string } | { ok: false; error: string } {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 3 || name.length > 40) {
    return { ok: false, error: "Semester name must be between 3 and 40 characters (e.g. Spring 2027)." };
  }
  const slug = semesterSlug(name);
  if (!slug) {
    return { ok: false, error: "Give the semester a name with letters or digits (e.g. Spring 2027)." };
  }
  if (input.existingSlugs.includes(slug)) {
    return { ok: false, error: `A semester with slug "${slug}" already exists in the archive.` };
  }
  const starts = input.starts.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(starts)) {
    return { ok: false, error: "Pick a valid start date (YYYY-MM-DD)." };
  }
  const [y, m, d] = starts.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    y < 2000 ||
    y > 2100 ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() + 1 !== m ||
    dt.getUTCDate() !== d
  ) {
    return { ok: false, error: "Pick a real calendar start date (YYYY-MM-DD)." };
  }
  const confirm = input.confirm.trim().replace(/\s+/g, " ");
  if (confirm.toLowerCase() !== name.toLowerCase()) {
    return { ok: false, error: `Type "${name}" in the confirmation box to start the new semester.` };
  }
  return { ok: true, name, slug, starts };
}
