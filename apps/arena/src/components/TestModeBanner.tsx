"use client";

import { useActionState } from "react";
import {
  TestModeBannerShell,
  type TestReactionItem,
} from "@pxl/ui/test-mode-banner";
import {
  clearReactionsAction,
  deleteTestAccountAction,
  returnFromTestAccount,
  runLiveMutation,
  type TestActionState,
} from "@/app/admin/test-actions";

export type { TestReactionItem };

type Props = {
  name: string;
  handle: string | null;
  kind: string;
  isAdmin: boolean;
  isDeveloper: boolean;
  groupId: string;
  expiresAtMs: number;
  nowMs: number;
  hasReturn: boolean;
  reactions: TestReactionItem[];
};

const QUICK_MUTATIONS = [
  { id: "add-solves", label: "+5 solves today" },
  { id: "bump-rating", label: "+120 CF rating" },
  { id: "drop-rating", label: "-100 CF rating" },
  { id: "add-gp", label: "+500 GP" },
  { id: "add-lecture", label: "+1 sandbox lecture" },
  { id: "add-assignment", label: "+1 coach problem" },
  { id: "toggle-admin", label: "Toggle Admin" },
  { id: "toggle-cf", label: "Toggle CF handle" },
  { id: "extend-ttl", label: "+1 hour TTL" },
] as const;

export function TestModeBanner({
  name,
  handle,
  kind,
  isAdmin,
  isDeveloper,
  groupId,
  expiresAtMs,
  nowMs,
  hasReturn,
  reactions,
}: Props) {
  const [state, mutateAction, pending] = useActionState<TestActionState, FormData>(
    runLiveMutation,
    undefined,
  );

  return (
    <TestModeBannerShell
      badge="TEST SANDBOX"
      summary={
        <>
          <strong className="text-glow">{handle ?? name}</strong> · {kind}
          {isAdmin ? " · admin" : ""}
          {isDeveloper ? " · dev" : ""}
        </>
      }
      expiresAtMs={expiresAtMs}
      nowMs={nowMs}
      note="prod writes & Discord/GitHub calls are intercepted"
      maxWidthClassName="max-w-7xl"
      openDrawerLabel={`CONTROLS & REACTIONS (${reactions.length}) ▼`}
      closeDrawerLabel="HIDE CONTROLS ▲"
      hasReturn={hasReturn}
      returnAction={returnFromTestAccount}
      returnLabel="RETURN TO MY ACCOUNT"
      deleteAction={deleteTestAccountAction}
      deleteTitle="DELETE TEST ACCOUNT"
      deleteMessage={`Permanently delete test account "${name}" and exit sandbox mode? This cannot be undone.`}
      deleteHiddenFields={{ groupId }}
      clearReactionsAction={clearReactionsAction}
      reactions={reactions}
      emptyReactionsMessage="No intercepted reactions yet. Any Discord message, DM, GitHub issue, or prod admin action will show up here instead of firing for real."
      leftPanel={
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-pixel text-[10px] text-title">LIVE TEST DATA CONTROLS</h2>
            {state?.ok && <span className="font-sans text-xs font-semibold text-acm-dark">{state.ok}</span>}
            {state?.error && <span className="font-sans text-xs font-semibold text-signal">{state.error}</span>}
          </div>
          <p className="font-sans text-xs text-ink/75">
            Inject or change data on this test account instantly without recreating it.
          </p>
          <div className="flex flex-wrap gap-2">
            {QUICK_MUTATIONS.map((m) => (
              <form key={m.id} action={mutateAction}>
                <input type="hidden" name="mutation" value={m.id} />
                <button
                  disabled={pending}
                  className="border-2 border-control bg-surface px-2.5 py-1 font-sans text-xs font-semibold text-ink hover:bg-sky disabled:opacity-50"
                >
                  {m.label}
                </button>
              </form>
            ))}
          </div>
        </div>
      }
    />
  );
}
