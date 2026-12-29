"use client";

import { Dialog } from "@pxl/ui/Dialog";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Pagination } from "@/components/Pagination";
import { renderAttendanceEmailTemplate } from "@/lib/email-templates";
import {
  attendanceShareUrl,
  attendanceStatusBadge,
  computeAttendanceStats,
  type AttendanceDeclineScope,
  type AttendanceStatus,
  type ResolvedAttendanceRecipient,
} from "@/lib/form-attendance";
import {
  type ClubSocialLinks,
  sanitizeDiscordInviteUrl,
  sanitizeSocialLinks,
} from "@/lib/notify-rules";
import { paginate } from "@/lib/pagination";
import {
  adminSetResponseAttendanceAction,
  sendFormAttendanceEmailsAction,
  setFormAttendanceShareEnabledAction,
} from "../actions";
import { CopyShareButton } from "./CopyShareButton";

export type SerializedAttendanceRow = {
  responseId: string;
  displayLabel: string;
  teamName: string | null;
  partySize: number;
  isTeam: boolean;
  lockedTeamName: string | null;
  recipients: ResolvedAttendanceRecipient[];
  unresolvedStudentIds: string[];
  attendanceStatus: AttendanceStatus | null;
  attendanceDeclineScope?: AttendanceDeclineScope | null;
  attendanceSentLabel: string | null;
  attendanceSentCount: number;
  attendanceUpdatedLabel: string | null;
  attendanceActorEmail: string | null;
  attendanceActorName: string | null;
  attendanceNote: string | null;
};

export type AttendanceWorkspaceData = {
  rows: SerializedAttendanceRow[];
  untrackedLockedTeamsCount?: number;
  formTitle: string;
  formSlug: string;
  shareLinkEnabled: boolean;
  eventWhen: string | null;
  eventLocation: string | null;
  emailFrom: string;
  replyToEmail: string | null;
  effectiveReplyTo: string;
  discordInviteUrl: string | null;
  socialLinks: ClubSocialLinks | null;
  emailFooterNote?: string | null;
  emailConfigured: boolean;
  emailChannelEnabled: boolean;
  canConfigureSettings: boolean;
  readOnly: boolean;
  readOnlyMessage: string | null;
};

type ScopeOption = "not_sent" | "pending" | "all" | "selected";
type StatusFilter = "all" | "confirmed" | "pending" | "declined" | "member_out" | "not_sent" | "no_email";
type PreviewVariant = "auto" | "team" | "individual";

export function AttendancePanel({
  formId,
  hasTeamStructure,
  data,
  selectedResponseIds = [],
  initialScope,
}: {
  formId: string;
  hasTeamStructure: boolean;
  data: AttendanceWorkspaceData;
  selectedResponseIds?: string[];
  initialScope?: ScopeOption;
}) {
  const router = useRouter();
  const selectedSet = useMemo(() => new Set(selectedResponseIds), [selectedResponseIds]);
  const [scope, setScope] = useState<ScopeOption>(() => {
    if (initialScope === "selected" && selectedResponseIds.length > 0) return "selected";
    const hasUnsent = data.rows.some((r) => r.attendanceStatus === null);
    return hasUnsent ? "not_sent" : "pending";
  });
  const [customMessage, setCustomMessage] = useState("");
  const [previewMessage, setPreviewMessage] = useState("");
  const [showPreview, setShowPreview] = useState(false);
  const [previewVariant, setPreviewVariant] = useState<PreviewVariant>("auto");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{ kind: "ok" | "warn" | "error"; text: string } | null>(null);
  const [rowFeedback, setRowFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sendPending, startSendTransition] = useTransition();
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [shareOverride, setShareOverride] = useState<{ base: boolean; value: boolean } | null>(null);
  const shareEnabled =
    shareOverride && shareOverride.base === data.shareLinkEnabled ? shareOverride.value : data.shareLinkEnabled;
  const [sharePending, startShareTransition] = useTransition();
  const [shareFeedback, setShareFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const sharePath = attendanceShareUrl(data.formSlug);

  function handleToggleShare(nextEnabled: boolean) {
    if (data.readOnly || sharePending) return;
    setShareFeedback(null);
    startShareTransition(async () => {
      try {
        const res = await setFormAttendanceShareEnabledAction({ formId, enabled: nextEnabled });
        if (!res.ok) {
          setShareFeedback({ kind: "error", text: res.error });
          return;
        }
        setShareOverride({ base: data.shareLinkEnabled, value: res.enabled });
        setShareFeedback({
          kind: "ok",
          text: res.enabled
            ? "Shareable attendance link is now ON — students can confirm using one link."
            : "Shareable attendance link is now OFF — only personal email links will work.",
        });
        router.refresh();
      } catch {
        setShareFeedback({ kind: "error", text: "Network error while updating shareable link setting." });
      }
    });
  }

  useEffect(() => {
    if (!showPreview || customMessage === previewMessage) return;
    const t = setTimeout(() => setPreviewMessage(customMessage), 180);
    return () => clearTimeout(t);
  }, [customMessage, previewMessage, showPreview]);

  const effectiveScope: ScopeOption = scope === "selected" && selectedResponseIds.length === 0 ? "not_sent" : scope;

  const stats = useMemo(() => computeAttendanceStats(data.rows), [data.rows]);
  const noEmailCount = useMemo(() => data.rows.filter((r) => r.recipients.length === 0).length, [data.rows]);
  const memberOutCount = useMemo(
    () => data.rows.filter((r) => r.attendanceDeclineScope === "member").length,
    [data.rows],
  );

  // Compute live preview of the currently selected send scope (fast O(N) pass)
  const scopePreview = useMemo(() => {
    const targeted = data.rows.filter((r) => {
      if (effectiveScope === "selected") return selectedSet.has(r.responseId);
      if (effectiveScope === "not_sent") return r.attendanceStatus === null;
      if (effectiveScope === "pending") return r.attendanceStatus === null || r.attendanceStatus === "pending";
      return true;
    });
    let totalEmails = 0;
    let fromStudentId = 0;
    let skippedNoEmail = 0;
    let unresolvedSidCount = 0;
    const arenaUserIds = new Set<string>();
    for (const r of targeted) {
      if (r.recipients.length === 0) {
        skippedNoEmail++;
      } else {
        totalEmails += r.recipients.length;
        for (const rec of r.recipients) {
          if (rec.source === "student_id") fromStudentId++;
          if (rec.userId) arenaUserIds.add(rec.userId);
        }
      }
      unresolvedSidCount += r.unresolvedStudentIds.length;
    }
    return {
      targeted,
      targetedCount: targeted.length,
      reachableResponses: targeted.length - skippedNoEmail,
      totalEmails,
      fromStudentId,
      arenaAccounts: arenaUserIds.size,
      skippedNoEmail,
      unresolvedSidCount,
    };
  }, [data.rows, effectiveScope, selectedSet]);

  const hasVariantChoice = useMemo(() => {
    if (hasTeamStructure) return true;
    let sawTeam = false;
    let sawSolo = false;
    for (const r of data.rows) {
      if (r.isTeam) sawTeam = true;
      else sawSolo = true;
      if (sawTeam && sawSolo) return true;
    }
    return false;
  }, [data.rows, hasTeamStructure]);

  const configuredFooterLinks = useMemo(() => {
    const socials = sanitizeSocialLinks(data.socialLinks);
    const discordInvite = sanitizeDiscordInviteUrl(data.discordInviteUrl);
    const socialLabels = [
      socials.instagram ? "Instagram" : null,
      socials.linkedin ? "LinkedIn" : null,
      socials.website ? "Website" : null,
    ].filter((x): x is string => Boolean(x));
    return {
      socialLabels,
      hasDiscordInvite: Boolean(discordInvite),
    };
  }, [data.socialLinks, data.discordInviteUrl]);

  const activePreviewMessage = confirmOpen ? customMessage : previewMessage;

  // Lazy-render the exact HTML email template when inline preview or confirm modal is open
  const emailPreview = useMemo(() => {
    if (!showPreview && !confirmOpen) return null;

    const findReachable = (rows: SerializedAttendanceRow[], wantTeam: boolean | null) =>
      rows.find((r) => r.recipients.length > 0 && (wantTeam === null || r.isTeam === wantTeam)) ?? null;
    const findAny = (rows: SerializedAttendanceRow[], wantTeam: boolean | null) =>
      rows.find((r) => wantTeam === null || r.isTeam === wantTeam) ?? null;

    const wantTeam = previewVariant === "auto" ? null : previewVariant === "team";
    const sampleRow =
      findReachable(scopePreview.targeted, wantTeam) ??
      findReachable(data.rows, wantTeam) ??
      findAny(scopePreview.targeted, wantTeam) ??
      findAny(data.rows, wantTeam);

    const isTeam = wantTeam ?? (sampleRow ? sampleRow.isTeam : hasTeamStructure);
    const firstRecipient = sampleRow?.recipients[0] ?? null;
    const recipientName = sampleRow ? (firstRecipient?.name ?? null) : "Sample Student";
    const teamLabel = sampleRow
      ? sampleRow.isTeam
        ? (sampleRow.teamName ?? sampleRow.displayLabel)
        : sampleRow.displayLabel
      : isTeam
        ? "Sample Team"
        : "Sample Student";

    const rendered = renderAttendanceEmailTemplate(
      {
        to: firstRecipient?.email ?? "student@std.psut.edu.jo",
        recipientName,
        formTitle: data.formTitle,
        teamLabel,
        isTeam,
        eventWhen: data.eventWhen,
        eventLocation: data.eventLocation,
        customMessage: activePreviewMessage.trim() || null,
        confirmUrl: `/forms/${data.formSlug}/attendance?preview=confirm`,
        declineUrl: `/forms/${data.formSlug}/attendance?preview=decline`,
        replyTo: data.replyToEmail,
        discordInviteUrl: data.discordInviteUrl,
        socialLinks: data.socialLinks,
        footerNote: data.emailFooterNote ?? null,
      },
      {
        fallbackReplyTo: data.effectiveReplyTo,
        preview: true,
      },
    );

    const sampleLabel = sampleRow
      ? firstRecipient
        ? `${firstRecipient.email}${sampleRow.isTeam ? ` (${teamLabel})` : ""}`
        : teamLabel
      : isTeam
        ? "Sample team registration"
        : "Sample individual registration";

    return {
      subject: rendered.subject,
      html: rendered.html,
      sampleLabel,
      isSampleFallback: !sampleRow,
      isTeam,
    };
  }, [
    showPreview,
    confirmOpen,
    previewVariant,
    scopePreview.targeted,
    data.rows,
    data.formTitle,
    data.formSlug,
    data.eventWhen,
    data.eventLocation,
    data.replyToEmail,
    data.effectiveReplyTo,
    data.discordInviteUrl,
    data.socialLinks,
    data.emailFooterNote,
    hasTeamStructure,
    activePreviewMessage,
  ]);

  // Pre-index search text once per row so keystrokes stay instant
  const searchIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of data.rows) {
      const hay = [
        r.displayLabel,
        r.teamName,
        r.lockedTeamName,
        r.attendanceActorName,
        r.attendanceActorEmail,
        r.attendanceNote,
        r.attendanceDeclineScope === "member" ? "1 member out" : null,
        ...r.recipients.flatMap((rec) => [rec.email, rec.name, rec.studentId]),
        ...r.unresolvedStudentIds,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      map.set(r.responseId, hay);
    }
    return map;
  }, [data.rows]);

  const qLower = search.trim().toLowerCase();
  const filteredRows = useMemo(() => {
    return data.rows.filter((r) => {
      if (filter === "confirmed" && r.attendanceStatus !== "confirmed") return false;
      if (filter === "declined" && r.attendanceStatus !== "declined") return false;
      if (filter === "pending" && r.attendanceStatus !== "pending") return false;
      if (filter === "member_out" && r.attendanceDeclineScope !== "member") return false;
      if (filter === "not_sent" && r.attendanceStatus !== null) return false;
      if (filter === "no_email" && r.recipients.length > 0) return false;
      if (qLower) {
        const hay = searchIndex.get(r.responseId) ?? "";
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [data.rows, filter, qLower, searchIndex]);

  const paged = paginate(filteredRows, page, pageSize);
  const canSend =
    !data.readOnly &&
    data.emailConfigured &&
    data.emailChannelEnabled &&
    scopePreview.totalEmails > 0 &&
    !sendPending;

  function executeSend() {
    setConfirmOpen(false);
    setSendFeedback(null);
    startSendTransition(async () => {
      try {
        const res = await sendFormAttendanceEmailsAction({
          formId,
          scope: effectiveScope,
          responseIds: effectiveScope === "selected" ? selectedResponseIds : undefined,
          customMessage: customMessage.trim() || null,
        });
        if (!res.ok) {
          setSendFeedback({ kind: "error", text: res.error });
          return;
        }
        const parts = [
          `Sent ${res.emailsSent} email${res.emailsSent === 1 ? "" : "s"} covering ${res.responsesReached} registration${res.responsesReached === 1 ? "" : "s"}.`,
        ];
        const extraChannels = [
          res.inAppSent > 0 ? `${res.inAppSent} in-app` : null,
          res.discordSent > 0 ? `${res.discordSent} on Discord` : null,
        ].filter((x): x is string => Boolean(x));
        if (extraChannels.length > 0) {
          parts.push(`Also notified ${extraChannels.join(" & ")}.`);
        }
        if (res.skippedNoEmail > 0) {
          parts.push(`Skipped ${res.skippedNoEmail} without a resolvable email.`);
        }
        if (res.replyToUsed) {
          parts.push(`Replies route to ${res.replyToUsed}.`);
        }
        if (res.warning) {
          parts.push(`Warning: ${res.warning}`);
        }
        setSendFeedback({ kind: res.emailsFailed > 0 ? "warn" : "ok", text: parts.join(" ") });
        router.refresh();
      } catch {
        setSendFeedback({ kind: "error", text: "Failed to send emails. Please try again." });
      }
    });
  }

  function handleResendSingle(row: SerializedAttendanceRow) {
    if (data.readOnly || busyRowId) return;
    setBusyRowId(row.responseId);
    setRowFeedback(null);
    sendFormAttendanceEmailsAction({
      formId,
      scope: "selected",
      responseIds: [row.responseId],
      customMessage: customMessage.trim() || null,
    })
      .then((res) => {
        if (!res.ok) {
          setRowFeedback({ kind: "error", text: res.error });
        } else {
          const extra = [
            res.inAppSent > 0 ? `${res.inAppSent} in-app` : null,
            res.discordSent > 0 ? `${res.discordSent} Discord` : null,
          ].filter((x): x is string => Boolean(x));
          setRowFeedback({
            kind: "ok",
            text: `Sent ${res.emailsSent} attendance email${res.emailsSent === 1 ? "" : "s"}${extra.length > 0 ? ` (+ ${extra.join(" & ")})` : ""} to ${row.displayLabel}.`,
          });
          router.refresh();
        }
      })
      .catch(() => {
        setRowFeedback({ kind: "error", text: "Network error while sending attendance email." });
      })
      .finally(() => setBusyRowId(null));
  }

  function handleSetStatus(row: SerializedAttendanceRow, status: AttendanceStatus | null) {
    if (data.readOnly || busyRowId) return;
    setBusyRowId(row.responseId);
    setRowFeedback(null);
    adminSetResponseAttendanceAction({
      formId,
      responseId: row.responseId,
      status,
    })
      .then((res) => {
        if (!res.ok) {
          setRowFeedback({ kind: "error", text: res.error });
        } else {
          router.refresh();
        }
      })
      .catch(() => {
        setRowFeedback({ kind: "error", text: "Network error while updating attendance status." });
      })
      .finally(() => setBusyRowId(null));
  }

  const confirmedPct = stats.total > 0 ? Math.round((stats.confirmed / stats.total) * 100) : 0;

  return (
    <div className="space-y-4">
      {data.readOnly && data.readOnlyMessage && (
        <div className="border-2 border-amber bg-amber/15 px-4 py-2.5 text-xs text-ink">
          {data.readOnlyMessage}
        </div>
      )}

      {(data.untrackedLockedTeamsCount ?? 0) > 0 && (
        <div className="border-2 border-line/35 bg-panel px-4 py-2.5 text-xs text-ink/85">
          Note: {data.untrackedLockedTeamsCount} committee-formed locked team
          {data.untrackedLockedTeamsCount === 1 ? "" : "s"} without an underlying form response{" "}
          {data.untrackedLockedTeamsCount === 1 ? "is" : "are"} not listed here.
        </div>
      )}

      {/* KPI Summary Strip (clickable filters) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            {
              key: "confirmed" as const,
              label: "CONFIRMED",
              count: stats.confirmed,
              users: stats.confirmedUsers,
              sub: `${confirmedPct}% of ${stats.total}`,
              bg: "bg-phosphor/20 border-phosphor",
              activeBg: "ring-2 ring-acm",
            },
            {
              key: "pending" as const,
              label: "PENDING",
              count: stats.pending,
              users: stats.pendingUsers,
              sub: "Awaiting reply",
              bg: "bg-amber/20 border-amber",
              activeBg: "ring-2 ring-acm",
            },
            {
              key: "declined" as const,
              label: "DECLINED",
              count: stats.declined,
              users: stats.declinedUsers,
              sub: "Can't attend",
              bg: "bg-signal/10 border-signal",
              activeBg: "ring-2 ring-acm",
            },
            {
              key: "not_sent" as const,
              label: "NOT SENT",
              count: stats.notSent,
              users: stats.notSentUsers,
              sub: "No email sent yet",
              bg: "bg-panel border-line/40",
              activeBg: "ring-2 ring-acm",
            },
          ] as const
        ).map((card) => (
          <button
            key={card.key}
            type="button"
            aria-pressed={filter === card.key}
            onClick={() => {
              setFilter((prev) => (prev === card.key ? "all" : card.key));
              setPage(1);
            }}
            className={`cursor-pointer border-2 p-3 text-left shadow-[2px_2px_0_0_var(--color-shadow)] transition-all hover:brightness-98 ${card.bg} ${
              filter === card.key ? card.activeBg : ""
            }`}
          >
            <p className="font-pixel text-[8px] uppercase text-ink/75">{card.label}</p>
            <p className="mt-1 font-display text-2xl font-bold text-title">{card.count}</p>
            <p className="text-[11px] text-ink/75">
              {hasTeamStructure ? `${card.users} participant${card.users === 1 ? "" : "s"} · ` : ""}
              {card.sub}
            </p>
          </button>
        ))}
      </div>

      {/* Shareable Attendance Link Panel */}
      <div className="space-y-3 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-pixel text-[9px] uppercase text-title">🔗 SHAREABLE ATTENDANCE LINK</h2>
              <span
                className={`px-2 py-0.5 font-pixel text-[7px] uppercase ${
                  shareEnabled ? "bg-phosphor text-console" : "bg-beige text-console/80"
                }`}
              >
                {shareEnabled ? "ON" : "OFF"}
              </span>
            </div>
            <p className="text-xs text-ink/75">
              One link you can share in WhatsApp, Discord, or a QR code. Signed-in Arena users auto-detect their
              {hasTeamStructure ? " team" : " registration"}; guests can enter their Student ID to confirm (cancelling a
              whole {hasTeamStructure ? "team" : "registration"} still requires sign-in or the personal email link).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={shareEnabled}
              disabled={data.readOnly || sharePending}
              onClick={() => handleToggleShare(!shareEnabled)}
              className={`min-h-8 cursor-pointer border-2 px-3 py-1.5 font-pixel text-[8px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-50 ${
                shareEnabled
                  ? "border-control/60 bg-panel text-title hover:border-line"
                  : "border-line bg-phosphor text-console hover:brightness-95"
              }`}
            >
              {sharePending ? "SAVING…" : shareEnabled ? "TURN OFF" : "ENABLE SHAREABLE LINK"}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/15 pt-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <code className="break-all border border-control/40 bg-panel px-2.5 py-1 text-xs text-title">
              {sharePath}
            </code>
            {!shareEnabled && (
              <span className="text-[11px] font-medium text-amber-900 dark:text-amber">
                Turn ON above before sharing
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <CopyShareButton
              path={sharePath}
              label="COPY ATTENDANCE LINK"
              className={shareEnabled ? "btn !px-3 !py-1.5 !text-[8px]" : "chip text-xs"}
            />
            {shareEnabled && (
              <Link href={sharePath} target="_blank" rel="noreferrer" className="chip text-xs">
                OPEN ↗
              </Link>
            )}
          </div>
        </div>

        {shareFeedback && (
          <div
            role={shareFeedback.kind === "error" ? "alert" : "status"}
            className={`border-2 px-3 py-2 text-xs font-medium ${
              shareFeedback.kind === "ok"
                ? "border-phosphor bg-phosphor/15 text-ink"
                : "border-signal bg-signal/10 text-signal"
            }`}
          >
            {shareFeedback.text}
          </div>
        )}
      </div>

      {/* Send Confirmation Emails Panel */}
      <div className="space-y-3.5 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-pixel text-[9px] uppercase text-title">✉ SEND ATTENDANCE CONFIRMATION EMAILS</h2>
            <p className="mt-1 text-xs text-ink/75">
              Emails every address in each response plus emails resolved from Student IDs, and notifies matched Arena accounts in-app &amp; via Discord DM (when enabled &amp; linked).
              {hasTeamStructure && " For teams, any one teammate confirming updates the whole team."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {data.replyToEmail ? (
              <span className="border-2 border-line/30 bg-panel px-2.5 py-1 text-xs text-ink">
                Reply-To: <strong className="font-mono text-title">{data.replyToEmail}</strong>
                {data.canConfigureSettings && (
                  <>
                    {" "}
                    ·{" "}
                    <Link href="/admin?section=notifications" className="font-semibold text-acm-dark underline">
                      Change
                    </Link>
                  </>
                )}
              </span>
            ) : (
              <span className="border-2 border-amber bg-amber/20 px-2.5 py-1 text-xs text-ink">
                No Reply-To email set
                {data.canConfigureSettings && (
                  <>
                    {" "}
                    ·{" "}
                    <Link href="/admin?section=notifications" className="font-semibold text-acm-dark underline">
                      Configure in Settings →
                    </Link>
                  </>
                )}
              </span>
            )}
          </div>
        </div>

        {(!data.emailConfigured || !data.emailChannelEnabled) && (
          <div className="border-2 border-signal bg-signal/10 px-3.5 py-2.5 text-xs text-signal">
            {!data.emailConfigured
              ? "Outbound email is not configured (RESEND_API_KEY is missing)."
              : "Email delivery is currently turned off in Admin → Notifications settings."}
          </div>
        )}

        {/* Scope Selector Pills */}
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["not_sent", `Not sent yet (${stats.notSent})`],
              ["pending", `Unconfirmed / Pending (${stats.notSent + stats.pending})`],
              ["all", `All responses (${stats.total})`],
              ...(selectedResponseIds.length > 0
                ? ([["selected", `Selected in Table (${selectedResponseIds.length})`]] as const)
                : []),
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setScope(id)}
              aria-pressed={effectiveScope === id}
              className={`cursor-pointer border-2 px-3 py-1.5 text-xs font-semibold transition-all ${
                effectiveScope === id
                  ? "border-line bg-navy text-paper shadow-[2px_2px_0_0_var(--color-shadow)]"
                  : "border-line/35 bg-panel text-ink hover:border-line"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Optional Organizer Note */}
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-title">Optional note in email (check-in time, room, instructions)</span>
          <textarea
            rows={2}
            maxLength={1000}
            value={customMessage}
            onChange={(e) => setCustomMessage(e.target.value)}
            disabled={sendPending || data.readOnly}
            placeholder="e.g. Doors open at 9:30 AM in Auditorium A. Please bring your student ID and a charged laptop."
            className="field text-xs"
          />
        </label>

        {/* Live Recipient Resolution Summary + Send Button */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/15 pt-3">
          <div className="space-y-1 text-xs text-ink/80">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <span>
                Will send <strong>{scopePreview.totalEmails}</strong> email
                {scopePreview.totalEmails === 1 ? "" : "s"} for{" "}
                <strong>{scopePreview.reachableResponses}</strong> registration
                {scopePreview.reachableResponses === 1 ? "" : "s"}
              </span>
              {scopePreview.fromStudentId > 0 && (
                <span className="inline-block bg-acm/15 px-1.5 py-0.5 font-semibold text-title">
                  {scopePreview.fromStudentId} resolved via Student ID
                </span>
              )}
              {scopePreview.arenaAccounts > 0 && (
                <span className="inline-block bg-phosphor/20 px-1.5 py-0.5 font-semibold text-title">
                  {scopePreview.arenaAccounts} matched Arena account{scopePreview.arenaAccounts === 1 ? "" : "s"} (in-app &amp; Discord if enabled)
                </span>
              )}
            </div>
            {(scopePreview.skippedNoEmail > 0 || scopePreview.unresolvedSidCount > 0) && (
              <p className="text-[11px] text-amber-900 dark:text-amber">
                {scopePreview.skippedNoEmail > 0 &&
                  `${scopePreview.skippedNoEmail} registration${scopePreview.skippedNoEmail === 1 ? "" : "s"} have no resolvable email and will be skipped. `}
                {scopePreview.unresolvedSidCount > 0 &&
                  `${scopePreview.unresolvedSidCount} Student ID${scopePreview.unresolvedSidCount === 1 ? "" : "s"} didn't match an Arena account.`}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={showPreview}
              aria-controls="attendance-email-preview"
              onClick={() => {
                const next = !showPreview;
                if (next) setPreviewMessage(customMessage);
                setShowPreview(next);
              }}
              className={`cursor-pointer border-2 px-3 py-2 font-pixel text-[8px] transition-all focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                showPreview
                  ? "border-line bg-navy text-paper shadow-[2px_2px_0_0_var(--color-shadow)] dark:border-acm dark:bg-acm dark:text-white"
                  : "border-line/40 bg-panel text-title hover:border-line"
              }`}
            >
              {showPreview ? "▲ HIDE PREVIEW" : "👁 PREVIEW EMAIL"}
            </button>

            <button
              type="button"
              disabled={!canSend}
              onClick={() => setConfirmOpen(true)}
              className="btn !px-4 !py-2 !text-[9px] disabled:opacity-50"
            >
              {sendPending
                ? "SENDING EMAILS…"
                : `✉ SEND CONFIRMATION EMAILS (${scopePreview.totalEmails})`}
            </button>
          </div>
        </div>

        {/* Inline Collapsible Email Template Preview */}
        {showPreview && emailPreview && (
          <div
            id="attendance-email-preview"
            className="overflow-hidden border-2 border-line bg-panel shadow-[2px_2px_0_0_var(--color-shadow)]"
          >
            {/* Preview Header & Controls */}
            <div className="flex flex-wrap items-start justify-between gap-2.5 border-b-2 border-line/20 bg-surface px-3.5 py-2.5 text-xs">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-pixel text-[7px] uppercase text-ink/65">SUBJECT</span>
                  <span className="break-words font-semibold text-title">{emailPreview.subject}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink/75">
                  <span>
                    From: <strong className="break-all font-mono text-ink">{data.emailFrom}</strong>
                  </span>
                  <span>
                    Reply-To: <strong className="break-all font-mono text-ink">{data.effectiveReplyTo}</strong>
                  </span>
                  <span>
                    {emailPreview.isSampleFallback ? "Sample:" : "Previewing:"}{" "}
                    <strong className="break-all font-mono text-ink">{emailPreview.sampleLabel}</strong>
                  </span>
                </div>
              </div>

              {hasVariantChoice && (
                <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Preview email variant">
                  {(
                    [
                      ["auto", "Auto"],
                      ["team", "Team"],
                      ["individual", "Individual"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={previewVariant === id}
                      onClick={() => setPreviewVariant(id)}
                      className={`min-h-8 cursor-pointer border px-2.5 py-1.5 text-[11px] font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber sm:min-h-0 sm:py-1 ${
                        previewVariant === id
                          ? "border-line bg-navy text-paper dark:border-acm dark:bg-acm dark:text-white"
                          : "border-line/35 bg-panel text-ink hover:border-line"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Footer Socials & Discord Config Status Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/15 bg-panel px-3.5 py-2 text-[11px] text-ink/80">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                {configuredFooterLinks.socialLabels.length > 0 ? (
                  <span>
                    Footer socials:{" "}
                    <strong className="text-title">{configuredFooterLinks.socialLabels.join(" · ")}</strong>
                  </span>
                ) : (
                  <span className="font-medium text-amber-900 dark:text-amber">
                    No club social links configured for the email footer yet.
                  </span>
                )}
                <span className="text-ink/40">·</span>
                <span>
                  Discord invite:{" "}
                  <strong className="text-title">
                    {configuredFooterLinks.hasDiscordInvite ? "Included" : "Not set"}
                  </strong>
                </span>
              </div>
              {data.canConfigureSettings && (
                <Link href="/admin?section=notifications" className="font-semibold text-acm-dark underline">
                  Configure in Settings →
                </Link>
              )}
            </div>

            {/* Sandboxed Exact HTML Email Render */}
            <iframe
              title="Attendance confirmation email preview"
              sandbox=""
              srcDoc={emailPreview.html}
              className="block h-[540px] w-full border-0 bg-[#f4efe6] sm:h-[600px]"
            />

            <div className="border-t border-line/15 bg-surface px-3.5 py-1.5 text-[11px] text-ink/70">
              Exact HTML template that will be sent (buttons and links are disabled in preview). Edits to your optional note above update live.
            </div>
          </div>
        )}

        {sendFeedback && (
          <div
            role={sendFeedback.kind === "error" ? "alert" : "status"}
            className={`border-2 px-3.5 py-2.5 text-xs font-medium ${
              sendFeedback.kind === "ok"
                ? "border-phosphor bg-phosphor/15 text-ink"
                : sendFeedback.kind === "warn"
                  ? "border-amber bg-amber/20 text-ink"
                  : "border-signal bg-signal/10 text-signal"
            }`}
          >
            {sendFeedback.text}
          </div>
        )}
      </div>

      {/* Attendance Roster Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              ["all", `All (${stats.total})`],
              ["confirmed", `✓ Confirmed (${stats.confirmed})`],
              ["pending", `⏳ Pending (${stats.pending})`],
              ["declined", `✕ Declined (${stats.declined})`],
              ...(memberOutCount > 0 ? ([["member_out", `⚠ 1 member out (${memberOutCount})`]] as const) : []),
              ["not_sent", `Not sent (${stats.notSent})`],
              ...(noEmailCount > 0 ? ([["no_email", `⚠ No email (${noEmailCount})`]] as const) : []),
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setFilter(id);
                setPage(1);
              }}
              aria-pressed={filter === id}
              className={`cursor-pointer border-2 px-2.5 py-1 text-xs font-medium ${
                filter === id
                  ? "border-line bg-navy text-paper"
                  : "border-line/30 bg-surface text-ink hover:border-line"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search team, email, student ID, or note..."
          className="field min-w-48 flex-1 sm:max-w-xs !py-1.5 text-xs"
        />
      </div>

      {rowFeedback && (
        <div
          role={rowFeedback.kind === "error" ? "alert" : "status"}
          className={`flex items-center justify-between gap-2 border-2 px-3.5 py-2 text-xs font-medium ${
            rowFeedback.kind === "ok"
              ? "border-phosphor bg-phosphor/15 text-ink"
              : "border-signal bg-signal/10 text-signal"
          }`}
        >
          <span>{rowFeedback.text}</span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setRowFeedback(null)}
            className="font-bold hover:opacity-70"
          >
            ✕
          </button>
        </div>
      )}

      {/* Attendance Roster Table */}
      <div className="overflow-x-auto border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">
        {filteredRows.length === 0 ? (
          <p className="p-6 text-center text-sm text-ink/70">
            No registrations match the current attendance filter{search ? ` ("${search}")` : ""}.
          </p>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b-2 border-line bg-navy text-paper">
                <th className="whitespace-nowrap px-3 py-2.5 font-pixel text-[8px]">REGISTRATION</th>
                <th className="min-w-52 px-3 py-2.5 font-pixel text-[8px]">RESOLVED EMAILS</th>
                <th className="whitespace-nowrap px-3 py-2.5 font-pixel text-[8px]">STATUS</th>
                <th className="min-w-44 px-3 py-2.5 font-pixel text-[8px]">CONFIRMED BY / NOTE</th>
                <th className="whitespace-nowrap px-3 py-2.5 font-pixel text-[8px] text-right">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/15">
              {paged.items.map((row) => {
                const badge = attendanceStatusBadge(row.attendanceStatus, row.attendanceSentCount);
                const isBusy = busyRowId === row.responseId;
                return (
                  <tr key={row.responseId} className="align-top hover:bg-panel/60">
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-title">{row.displayLabel}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {row.isTeam && (
                          <span
                            className="bg-acm/15 px-1.5 py-0.5 font-pixel text-[7px] text-title"
                            title={
                              row.attendanceDeclineScope === "member" && row.partySize > 1
                                ? `1 member out — ${Math.max(1, row.partySize - 1)} of ${row.partySize} attending`
                                : undefined
                            }
                          >
                            {row.attendanceDeclineScope === "member" && row.partySize > 1
                              ? `TEAM OF ${Math.max(1, row.partySize - 1)}/${row.partySize}`
                              : `TEAM OF ${row.partySize}`}
                          </span>
                        )}
                        {row.lockedTeamName && (
                          <span className="bg-grape/20 px-1.5 py-0.5 font-pixel text-[7px] text-title">
                            LOCKED TEAM
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-3 py-2.5">
                      {row.recipients.length === 0 ? (
                        <span className="font-medium text-signal">No resolvable email</span>
                      ) : (
                        <ul className="space-y-1">
                          {row.recipients.map((rec) => (
                            <li key={rec.email} className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[11px] text-ink">{rec.email}</span>
                              {rec.source === "student_id" && (
                                <span
                                  className="bg-acm/15 px-1 py-0.2 text-[10px] font-semibold text-acm-dark"
                                  title={`Resolved from Student ID ${rec.studentId ?? ""}`}
                                >
                                  via ID
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                      {row.unresolvedStudentIds.length > 0 && (
                        <p className="mt-1 text-[11px] text-amber-900 dark:text-amber">
                          Unresolved ID{row.unresolvedStudentIds.length === 1 ? "" : "s"}:{" "}
                          <span className="font-mono">{row.unresolvedStudentIds.join(", ")}</span>
                        </p>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className={`inline-block px-2 py-0.5 font-pixel text-[7px] ${badge.cls}`}>
                          {badge.label}
                        </span>
                        {row.attendanceDeclineScope === "member" && (
                          <span
                            className="inline-block bg-amber px-1.5 py-0.5 font-pixel text-[7px] text-console"
                            title="One team member indicated they personally cannot attend; rest of team may still attend"
                          >
                            ⚠ 1 MEMBER OUT
                          </span>
                        )}
                      </div>
                      {row.attendanceSentCount > 0 && (
                        <div className="mt-1 text-[11px] text-ink/65">
                          Sent {row.attendanceSentCount}×{row.attendanceSentLabel ? ` · ${row.attendanceSentLabel}` : ""}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-2.5">
                      {row.attendanceActorName || row.attendanceActorEmail ? (
                        <div className="space-y-0.5">
                          <div className="font-medium text-ink">
                            {row.attendanceDeclineScope === "member"
                              ? `Only ${row.attendanceActorName ?? row.attendanceActorEmail} can't attend`
                              : (row.attendanceActorName ?? row.attendanceActorEmail)}
                          </div>
                          {row.attendanceActorName &&
                            row.attendanceActorEmail &&
                            !row.attendanceActorName.includes(row.attendanceActorEmail) && (
                              <div className="font-mono text-[11px] text-ink/65">{row.attendanceActorEmail}</div>
                            )}
                          {row.attendanceUpdatedLabel && (
                            <div className="text-[11px] text-ink/65">{row.attendanceUpdatedLabel}</div>
                          )}
                        </div>
                      ) : (
                        <span className="text-ink/50">—</span>
                      )}
                      {row.attendanceNote && (
                        <p className="mt-1 border-l-2 border-line/30 pl-2 text-[11px] text-ink/80">
                          {row.attendanceNote}
                        </p>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1">
                        <button
                          type="button"
                          disabled={
                            data.readOnly ||
                            isBusy ||
                            (row.attendanceStatus === "confirmed" && row.attendanceDeclineScope !== "member")
                          }
                          onClick={() => handleSetStatus(row, "confirmed")}
                          title={
                            row.attendanceStatus === "confirmed" && row.attendanceDeclineScope === "member"
                              ? "Mark whole team confirmed (clears 1 member out flag)"
                              : "Mark as Confirmed"
                          }
                          aria-label={`Mark ${row.displayLabel} as confirmed`}
                          className="cursor-pointer border border-line/40 bg-phosphor/20 px-1.5 py-1 text-[11px] font-bold text-ink hover:bg-phosphor hover:text-console disabled:opacity-40"
                        >
                          ✓
                        </button>
                        <button
                          type="button"
                          disabled={data.readOnly || isBusy || row.attendanceStatus === "declined"}
                          onClick={() => handleSetStatus(row, "declined")}
                          title="Mark as Declined"
                          aria-label={`Mark ${row.displayLabel} as declined`}
                          className="cursor-pointer border border-signal/50 bg-signal/10 px-1.5 py-1 text-[11px] font-bold text-signal hover:bg-signal hover:text-white disabled:opacity-40"
                        >
                          ✕
                        </button>
                        {row.attendanceStatus !== null && (
                          <button
                            type="button"
                            disabled={data.readOnly || isBusy}
                            onClick={() => handleSetStatus(row, null)}
                            title="Reset attendance status"
                            aria-label={`Reset attendance status for ${row.displayLabel}`}
                            className="cursor-pointer border border-line/35 bg-panel px-1.5 py-1 text-[11px] text-ink/75 hover:bg-beige hover:text-console disabled:opacity-40"
                          >
                            ↺
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={
                            data.readOnly ||
                            isBusy ||
                            !data.emailConfigured ||
                            !data.emailChannelEnabled ||
                            row.recipients.length === 0
                          }
                          onClick={() => handleResendSingle(row)}
                          title={
                            row.recipients.length === 0
                              ? "No resolvable email"
                              : `Send attendance email to ${row.recipients.length} recipient(s)`
                          }
                          className="cursor-pointer border border-line/40 bg-surface px-2 py-1 font-pixel text-[7px] text-title hover:bg-sky/35 disabled:opacity-40"
                        >
                          {isBusy ? "…" : row.attendanceSentCount > 0 ? "✉ RESEND" : "✉ SEND"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {filteredRows.length > pageSize && (
        <Pagination
          page={paged.page}
          total={paged.total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(s) => {
            setPageSize(s);
            setPage(1);
          }}
        />
      )}

      <Dialog
        open={confirmOpen}
        onClose={() => {
          if (!sendPending) setConfirmOpen(false);
        }}
        title="PREVIEW & SEND ATTENDANCE CONFIRMATION"
        size="lg"
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={sendPending}
              onClick={() => setConfirmOpen(false)}
              className="btn btn-ghost !px-3.5 !py-2 !text-[8px]"
            >
              CANCEL
            </button>
            <button
              type="button"
              disabled={sendPending || !canSend}
              onClick={executeSend}
              className="btn !px-4 !py-2 !text-[8px] disabled:opacity-50"
            >
              {sendPending
                ? "SENDING…"
                : `✉ CONFIRM & SEND ${scopePreview.totalEmails} EMAIL${scopePreview.totalEmails === 1 ? "" : "S"}`}
            </button>
          </div>
        }
      >
        <div className="space-y-3.5">
          <p className="text-xs leading-relaxed text-ink">
            Review the exact email below before sending{" "}
            <strong className="text-title">
              {scopePreview.totalEmails} email{scopePreview.totalEmails === 1 ? "" : "s"}
            </strong>{" "}
            covering{" "}
            <strong className="text-title">
              {scopePreview.reachableResponses} registration{scopePreview.reachableResponses === 1 ? "" : "s"}
            </strong>
            .
          </p>

          <ul className="space-y-1 border-2 border-line/20 bg-panel px-3 py-2 text-[11px] text-ink/85">
            {scopePreview.arenaAccounts > 0 && (
              <li>
                • {scopePreview.arenaAccounts} matched Arena account{scopePreview.arenaAccounts === 1 ? "" : "s"} will
                also receive an In-App notification &amp; Discord DM (when enabled &amp; linked).
              </li>
            )}
            {scopePreview.fromStudentId > 0 && (
              <li>
                • {scopePreview.fromStudentId} email{scopePreview.fromStudentId === 1 ? "" : "s"} resolved automatically
                via Student ID.
              </li>
            )}
            {scopePreview.skippedNoEmail > 0 && (
              <li>
                • {scopePreview.skippedNoEmail} registration{scopePreview.skippedNoEmail === 1 ? "" : "s"} have no email
                and will be skipped.
              </li>
            )}
            <li>
              •{" "}
              {data.replyToEmail
                ? `Student replies will go to ${data.replyToEmail}.`
                : `Replies will default to ${data.effectiveReplyTo} (customizable in Admin → Notifications).`}
            </li>
          </ul>

          {emailPreview && (
            <div className="overflow-hidden border-2 border-line bg-panel shadow-[2px_2px_0_0_var(--color-shadow)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/20 bg-surface px-3 py-2 text-xs">
                <div className="min-w-0">
                  <span className="font-pixel text-[7px] uppercase text-ink/65">SUBJECT: </span>
                  <strong className="break-words text-title">{emailPreview.subject}</strong>
                </div>
                <span className="font-mono text-[11px] text-ink/70">{emailPreview.sampleLabel}</span>
              </div>
              <iframe
                title="Attendance confirmation email pre-send preview"
                srcDoc={emailPreview.html}
                sandbox=""
                className="h-[min(360px,48dvh)] w-full border-0 bg-[#f4efe6]"
              />
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
