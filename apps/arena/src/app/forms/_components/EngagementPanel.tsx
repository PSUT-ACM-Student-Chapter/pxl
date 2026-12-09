"use client";

import { useState, useTransition } from "react";
import type { FormCategory } from "@/lib/form-schema";
import { nudgeUnfinishedFormUsersAction } from "../actions";

export type SerializedEngagement = {
  id: string;
  userId: string;
  stage: "opened" | "started" | "submitted" | "edited" | "deleted";
  answeredCount: number;
  totalQuestions: number;
  lastSectionTitle: string | null;
  openedLabel: string;
  lastActiveLabel: string;
  userHandle: string | null;
  userName: string;
  userEmail: string;
};

type ActivityFilter = "all" | "started" | "opened" | "edited" | "deleted";
type NudgeAudience = "all_unfinished" | "started" | "opened" | "deleted";

export function EngagementPanel({
  formId,
  formTitle,
  formCategory,
  engagements,
}: {
  formId: string;
  formTitle: string;
  formCategory: FormCategory;
  engagements: SerializedEngagement[];
}) {
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [audience, setAudience] = useState<NudgeAudience>("all_unfinished");
  const [title, setTitle] = useState(`Finish registering for ${formTitle}`);
  const [body, setBody] = useState(
    formCategory === "contest"
      ? `You opened ${formTitle} earlier — your progress is saved! Looking for a team? You can register Solo and we'll pair you up.`
      : `You opened ${formTitle} earlier — jump back in and submit before the deadline!`,
  );
  const [channels, setChannels] = useState<{ in_app: boolean; discord: boolean; email: boolean }>({
    in_app: true,
    discord: true,
    email: false,
  });
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const selectedChannels = (
    [
      channels.in_app ? "in_app" : null,
      channels.discord ? "discord" : null,
      channels.email ? "email" : null,
    ] as const
  ).filter((c): c is "in_app" | "discord" | "email" => c !== null);

  const started = engagements.filter((e) => e.stage === "started");
  const opened = engagements.filter((e) => e.stage === "opened");
  const edited = engagements.filter((e) => e.stage === "edited");
  const deleted = engagements.filter((e) => e.stage === "deleted");
  const allActivity = engagements.filter((e) => e.stage !== "submitted");
  const unfinished = engagements.filter(
    (e) => e.stage === "started" || e.stage === "opened" || e.stage === "deleted",
  );
  const visible =
    filter === "started"
      ? started
      : filter === "opened"
        ? opened
        : filter === "edited"
          ? edited
          : filter === "deleted"
            ? deleted
            : allActivity;

  const audienceCount =
    audience === "started"
      ? started.length
      : audience === "opened"
        ? opened.length
        : audience === "deleted"
          ? deleted.length
          : unfinished.length;

  function applyPreset(preset: "finish" | "team") {
    setStatus(null);
    if (preset === "team") {
      setTitle(`Need a team for ${formTitle}?`);
      setBody(
        `Saw you checking out ${formTitle}! If you're still looking for teammates, switch to Solo and we'll pair you up with a great team.`,
      );
    } else {
      setTitle(`Finish your form: ${formTitle}`);
      setBody(
        `Your progress on ${formTitle} is saved — jump back in and submit before the form closes!`,
      );
    }
  }

  function sendNudge(e: React.FormEvent) {
    e.preventDefault();
    if (selectedChannels.length === 0) {
      setStatus({ kind: "error", text: "Pick at least one delivery channel." });
      return;
    }
    setStatus(null);
    startTransition(async () => {
      const res = await nudgeUnfinishedFormUsersAction({
        formId,
        audience,
        title,
        body,
        channels: selectedChannels,
      });
      if (!res.ok) {
        setStatus({ kind: "error", text: res.error });
        return;
      }
      setStatus({
        kind: "ok",
        text: `Sent nudge to ${res.reached} of ${res.targeted} student${res.targeted === 1 ? "" : "s"}.`,
      });
    });
  }

  return (
    <div className="space-y-5">
      {/* Student Activity List */}
      <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-pixel text-[10px] text-title">STUDENT ACTIVITY</h2>
            <p className="mt-0.5 text-xs text-ink/70">
              Tracks signed-in students who opened, started, edited, or deleted their response — with timestamps.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", `All activity (${allActivity.length})`],
                ["started", `Started (${started.length})`],
                ["opened", `Opened only (${opened.length})`],
                ["edited", `Edited (${edited.length})`],
                ["deleted", `Deleted (${deleted.length})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={`chip text-xs ${filter === k ? "!border-acm !bg-sky/40" : ""}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {visible.length === 0 ? (
          <p className="mt-4 border-t border-ink/10 pt-4 text-center text-xs text-ink/65">
            No students in this group right now.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto border-2 border-line/30">
            <table className="w-full text-left text-xs">
              <thead className="border-b-2 border-line/30 bg-panel text-[11px] font-semibold text-title">
                <tr>
                  <th className="px-3 py-2">Student</th>
                  <th className="px-3 py-2">Activity</th>
                  <th className="px-3 py-2">Last section</th>
                  <th className="px-3 py-2">When</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/10">
                {visible.map((e) => (
                  <tr key={e.id} className="hover:bg-panel/40">
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-title">
                        {e.userName}
                        {e.userHandle ? <span className="ml-1 font-normal text-acm-dark">@{e.userHandle}</span> : null}
                      </p>
                      <p className="text-[11px] text-ink/65">{e.userEmail}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      {e.stage === "started" ? (
                        <span className="inline-block bg-amber/35 px-2 py-0.5 font-pixel text-[7px] text-ink">
                          STARTED · {e.answeredCount}/{e.totalQuestions || "?"}
                        </span>
                      ) : e.stage === "edited" ? (
                        <span className="inline-block bg-phosphor/60 px-2 py-0.5 font-pixel text-[7px] text-ink">
                          ✎ EDITED RESPONSE
                        </span>
                      ) : e.stage === "deleted" ? (
                        <span className="inline-block bg-signal px-2 py-0.5 font-pixel text-[7px] text-white">
                          🗑 DELETED RESPONSE
                        </span>
                      ) : (
                        <span className="inline-block bg-sky/45 px-2 py-0.5 font-pixel text-[7px] text-ink">
                          OPENED ONLY
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-ink/80">{e.lastSectionTitle || "—"}</td>
                    <td className="px-3 py-2.5 text-ink/70">{e.lastActiveLabel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 1-Click Targeted Nudge Panel */}
      {unfinished.length > 0 && (
        <form
          onSubmit={sendNudge}
          className="space-y-3 border-2 border-line bg-panel p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-pixel text-[10px] text-title">SEND TARGETED NUDGE</h3>
              <p className="mt-0.5 text-xs text-ink/75">
                Nudge students who haven&apos;t submitted (or deleted their submission) via Arena notifications.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={() => applyPreset("finish")} className="chip text-xs">
                Preset: Finish form
              </button>
              {formCategory === "contest" && (
                <button type="button" onClick={() => applyPreset("team")} className="chip text-xs">
                  Preset: Need a team?
                </button>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="nudge-audience" className="block text-xs font-semibold text-title">
                Target group
              </label>
              <select
                id="nudge-audience"
                value={audience}
                onChange={(e) => setAudience(e.target.value as NudgeAudience)}
                className="mt-1 h-9 w-full border-2 border-control bg-surface px-2.5 text-xs text-ink focus:border-acm focus:outline-none"
              >
                <option value="all_unfinished">All not submitted ({unfinished.length})</option>
                <option value="started">Started only ({started.length})</option>
                <option value="opened">Opened only ({opened.length})</option>
                <option value="deleted">Deleted response ({deleted.length})</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="nudge-title" className="block text-xs font-semibold text-title">
                Notification title
              </label>
              <input
                id="nudge-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={140}
                required
                className="mt-1 h-9 w-full border-2 border-control bg-surface px-3 text-xs text-ink focus:border-acm focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="nudge-body" className="block text-xs font-semibold text-title">
              Message
            </label>
            <textarea
              id="nudge-body"
              rows={2}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={800}
              required
              className="field mt-1 text-xs"
            />
          </div>

          {status && (
            <p
              role="status"
              className={`text-xs font-semibold ${status.kind === "ok" ? "text-acm-dark" : "text-signal"}`}
            >
              {status.kind === "ok" ? "✔ " : "▲ "}
              {status.text}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
              <span className="font-semibold text-title">Send via:</span>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={channels.in_app}
                  onChange={(e) => setChannels((c) => ({ ...c, in_app: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-[var(--color-acm)]"
                />
                <span>🔔 In-app notification</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={channels.discord}
                  onChange={(e) => setChannels((c) => ({ ...c, discord: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-[var(--color-acm)]"
                />
                <span>💬 Discord DM</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={channels.email}
                  onChange={(e) => setChannels((c) => ({ ...c, email: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-[var(--color-acm)]"
                />
                <span>✉ Email</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={pending || audienceCount === 0 || selectedChannels.length === 0}
              className="btn disabled:opacity-60"
            >
              {pending ? "SENDING..." : `SEND NUDGE TO ${audienceCount} STUDENT${audienceCount === 1 ? "" : "S"} →`}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
