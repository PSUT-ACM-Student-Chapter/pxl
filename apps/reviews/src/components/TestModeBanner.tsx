"use client";

import Link from "next/link";
import { useState } from "react";
import {
  clearReviewsReactionsAction,
  deleteReviewsTestAction,
  returnFromReviewsTestAction,
} from "@/app/admin/test-actions";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";

export type ReviewsReactionItem = {
  id: string;
  kind: string;
  action: string;
  summary: string;
  at: string;
};

type Props = {
  role: "admin" | "trainer";
  name: string;
  groupId: string;
  expiresAtMs: number;
  nowMs: number;
  hasReturn: boolean;
  openCodes: { id: string; title: string; code: string }[];
  reactions: ReviewsReactionItem[];
};

const KIND_STYLE: Record<string, string> = {
  admin: "bg-signal text-white",
  email: "bg-sky text-ink",
  moderation: "bg-amber text-ink",
  sandbox: "bg-paper text-ink",
};

export function TestModeBanner({
  role,
  name,
  groupId,
  expiresAtMs,
  nowMs,
  hasReturn,
  openCodes,
  reactions,
}: Props) {
  const [open, setOpen] = useState(false);
  const minsLeft = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 60_000));
  const timeLabel = minsLeft >= 60 ? `${Math.floor(minsLeft / 60)}h ${minsLeft % 60}m left` : `${minsLeft}m left`;

  return (
    <aside aria-label="Test account sandbox" className="border-b-[3px] border-ink bg-navy text-paper">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 font-term text-lg">
        <span className="border-2 border-phosphor bg-ink px-2 py-0.5 font-pixel text-[9px] text-phosphor">
          TEST {role.toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <strong>{name}</strong> · <span className="text-amber">{timeLabel}</span>
          <span className="hidden text-paper/80 sm:inline"> · isolated from real semester stats &amp; prod writes</span>
        </span>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="border-2 border-ink bg-paper px-2.5 py-0.5 font-sans text-xs font-bold text-ink hover:bg-amber"
          >
            {open ? "HIDE ▲" : `REACTIONS (${reactions.length})${openCodes.length ? ` · ${openCodes.length} LIVE` : ""} ▼`}
          </button>

          {hasReturn && (
            <form action={returnFromReviewsTestAction}>
              <input type="hidden" name="mode" value={role} />
              <button className="border-2 border-ink bg-phosphor px-2.5 py-0.5 font-sans text-xs font-bold text-ink hover:bg-paper">
                {role === "trainer" ? "EXIT TRAINER" : "RETURN TO ADMIN"}
              </button>
            </form>
          )}

          <form action={deleteReviewsTestAction}>
            <input type="hidden" name="groupId" value={groupId} />
            <ConfirmSubmit
              label="DELETE & EXIT"
              title="DELETE_TEST.EXE"
              message={`Permanently delete test account "${name}" and exit sandbox mode? All sandbox lectures, reviews, and reactions will be removed. This cannot be undone.`}
              confirmLabel="DELETE & EXIT"
              className="border-2 border-ink bg-signal px-2.5 py-0.5 font-sans text-xs font-bold text-white hover:opacity-90"
            />
          </form>
        </div>
      </div>

      {open && (
        <div className="border-t-2 border-ink bg-paper text-ink">
          <div className="mx-auto grid max-w-5xl gap-4 px-4 py-4 md:grid-cols-2">
            <div className="space-y-2">
              <h2 className="font-pixel text-[10px] text-navy">OPEN TEST LECTURE LINKS</h2>
              {openCodes.length === 0 ? (
                <p className="font-sans text-xs text-ink/70">
                  No open test lectures on this account. Create a lecture in the trainer portal or pick the Active Trainer template to test the anonymous student review form.
                </p>
              ) : (
                <ul className="space-y-1.5 font-sans text-xs">
                  {openCodes.map((l) => (
                    <li key={l.id} className="flex items-center justify-between gap-2 border-2 border-ink bg-white p-2">
                      <span className="truncate font-semibold">{l.title}</span>
                      <Link
                        href={`/r/${l.code}`}
                        className="shrink-0 border border-ink bg-phosphor px-2 py-0.5 font-mono text-xs font-bold text-ink hover:bg-amber"
                      >
                        /r/{l.code} ▶
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="font-pixel text-[10px] text-navy">INTERCEPTED TEST REACTIONS ({reactions.length})</h2>
                {reactions.length > 0 && (
                  <form action={clearReviewsReactionsAction}>
                    <input type="hidden" name="groupId" value={groupId} />
                    <ConfirmSubmit
                      label="Clear"
                      title="CLEAR_REACTIONS.EXE"
                      message="Clear all intercepted test reactions for this sandbox account? This cannot be undone."
                      confirmLabel="CLEAR LOG"
                      className="font-sans text-xs font-semibold text-signal hover:underline"
                    />
                  </form>
                )}
              </div>
              {reactions.length === 0 ? (
                <p className="font-sans text-xs text-ink/70">
                  No intercepted reactions yet. Any prod admin action, invite link, or moderation write from a test admin is logged here instead of changing prod.
                </p>
              ) : (
                <ul className="max-h-44 space-y-1.5 overflow-y-auto border-2 border-ink bg-white p-2 font-sans text-xs">
                  {reactions.map((r) => (
                    <li key={r.id} className="flex items-start gap-2 border-b border-ink/10 pb-1 last:border-b-0 last:pb-0">
                      <span className={`shrink-0 border border-ink px-1.5 py-0.5 text-[10px] font-bold uppercase ${KIND_STYLE[r.kind] ?? KIND_STYLE.sandbox}`}>
                        {r.kind}
                      </span>
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold">{r.action}</span>: {r.summary}
                      </div>
                      <span className="shrink-0 text-[10px] text-ink/60">{r.at.slice(11, 19)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
