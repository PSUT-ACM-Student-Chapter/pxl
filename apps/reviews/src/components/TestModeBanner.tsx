"use client";

import Link from "next/link";
import {
  TestModeBannerShell,
  type TestReactionItem,
} from "@pxl/ui/test-mode-banner";
import {
  clearReviewsReactionsAction,
  deleteReviewsTestAction,
  returnFromReviewsTestAction,
} from "@/app/admin/test-actions";

export type ReviewsReactionItem = TestReactionItem;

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
  return (
    <TestModeBannerShell
      badge={`TEST ${role.toUpperCase()}`}
      summary={<strong className="text-glow">{name}</strong>}
      expiresAtMs={expiresAtMs}
      nowMs={nowMs}
      note="isolated from real semester stats & prod writes"
      maxWidthClassName="max-w-5xl"
      openDrawerLabel={`REACTIONS (${reactions.length})${openCodes.length ? ` · ${openCodes.length} LIVE` : ""} ▼`}
      closeDrawerLabel="HIDE ▲"
      hasReturn={hasReturn}
      returnAction={returnFromReviewsTestAction}
      returnLabel={role === "trainer" ? "EXIT TRAINER" : "RETURN TO ADMIN"}
      returnHiddenFields={{ mode: role }}
      deleteAction={deleteReviewsTestAction}
      deleteTitle="DELETE_TEST.EXE"
      deleteMessage={`Permanently delete test account "${name}" and exit sandbox mode? All sandbox lectures, reviews, and reactions will be removed. This cannot be undone.`}
      deleteHiddenFields={{ groupId }}
      clearReactionsAction={clearReviewsReactionsAction}
      clearReactionsTitle="CLEAR_REACTIONS.EXE"
      clearReactionsHiddenFields={{ groupId }}
      reactions={reactions}
      emptyReactionsMessage="No intercepted reactions yet. Any prod admin action, invite link, or moderation write from a test admin is logged here instead of changing prod."
      leftPanel={
        <div className="space-y-2">
          <h2 className="font-pixel text-[10px] text-title">OPEN TEST LECTURE LINKS</h2>
          {openCodes.length === 0 ? (
            <p className="font-sans text-xs text-ink/75">
              No open test lectures on this account. Create a lecture in the trainer portal or pick the Active Trainer template to test the anonymous student review form.
            </p>
          ) : (
            <ul className="space-y-1.5 font-sans text-xs">
              {openCodes.map((l) => (
                <li
                  key={l.id}
                  className="flex items-center justify-between gap-2 border-2 border-line bg-surface p-2 text-ink"
                >
                  <span className="truncate font-semibold">{l.title}</span>
                  <Link
                    href={`/r/${l.code}`}
                    className="shrink-0 border border-line bg-phosphor px-2 py-0.5 font-mono text-xs font-bold text-console hover:bg-amber"
                  >
                    /r/{l.code} ▶
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      }
    />
  );
}
