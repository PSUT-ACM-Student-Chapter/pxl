"use client";

import { useActionState, useState } from "react";
import {
  clearReactionsAction,
  deleteTestAccountAction,
  returnFromTestAccount,
  runLiveMutation,
  type TestActionState,
} from "@/app/admin/test-actions";
import { ConfirmButton } from "@/components/ConfirmButton";

export type TestReactionItem = {
  id: string;
  kind: string;
  action: string;
  summary: string;
  at: string;
};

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

const KIND_STYLE: Record<string, string> = {
  discord: "bg-acm text-white",
  github: "bg-console text-paper",
  admin: "bg-signal text-white",
  training: "bg-phosphor text-console",
  coaching: "bg-navy text-glow",
  duel: "bg-amber text-console",
  email: "bg-sky text-ink",
  sandbox: "bg-panel text-ink",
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
  const [open, setOpen] = useState(false);
  const [state, mutateAction, pending] = useActionState<TestActionState, FormData>(runLiveMutation, undefined);
  const minsLeft = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 60_000));
  const timeLabel = minsLeft >= 60 ? `${Math.floor(minsLeft / 60)}h ${minsLeft % 60}m left` : `${minsLeft}m left`;

  return (
    <aside aria-label="Test account sandbox" className="border-b-[3px] border-line bg-console text-paper">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 font-term text-lg">
        <span className="border-2 border-phosphor bg-crt px-2 py-0.5 font-pixel text-[9px] tracking-wider text-phosphor">
          TEST SANDBOX
        </span>
        <span className="min-w-0 flex-1 text-paper">
          <strong className="text-glow">{handle ?? name}</strong> · {kind}
          {isAdmin ? " · admin" : ""}
          {isDeveloper ? " · dev" : ""} · <span className="text-amber">{timeLabel}</span>
          <span className="hidden text-paper/75 md:inline"> · prod writes &amp; Discord/GitHub calls are intercepted</span>
        </span>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="border-2 border-glow/60 bg-navy px-2.5 py-0.5 font-sans text-xs font-bold text-glow hover:bg-acm hover:text-white"
          >
            {open ? "HIDE CONTROLS ▲" : `CONTROLS & REACTIONS (${reactions.length}) ▼`}
          </button>

          {hasReturn && (
            <form action={returnFromTestAccount}>
              <button className="border-2 border-console bg-phosphor px-2.5 py-0.5 font-sans text-xs font-bold text-console hover:bg-amber">
                RETURN TO MY ACCOUNT
              </button>
            </form>
          )}

          <form action={deleteTestAccountAction}>
            <input type="hidden" name="groupId" value={groupId} />
            <ConfirmButton
              title="DELETE TEST ACCOUNT"
              message={`Permanently delete test account "${name}" and exit sandbox mode? This cannot be undone.`}
              confirmLabel="DELETE & EXIT"
              className="border-2 border-console bg-signal px-2.5 py-0.5 font-sans text-xs font-bold text-white hover:opacity-90"
            >
              DELETE &amp; EXIT
            </ConfirmButton>
          </form>
        </div>
      </div>

      {open && (
        <div className="border-t-2 border-line bg-panel text-ink">
          <div className="mx-auto grid max-w-7xl gap-4 px-4 py-4 md:grid-cols-2">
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

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="font-pixel text-[10px] text-title">INTERCEPTED TEST REACTIONS ({reactions.length})</h2>
                {reactions.length > 0 && (
                  <form action={clearReactionsAction}>
                    <ConfirmButton
                      title="CLEAR TEST REACTIONS"
                      message="Clear all intercepted test reactions for this sandbox account? This cannot be undone."
                      confirmLabel="CLEAR LOG"
                      className="font-sans text-xs font-semibold text-signal hover:underline"
                    >
                      Clear log
                    </ConfirmButton>
                  </form>
                )}
              </div>
              {reactions.length === 0 ? (
                <p className="font-sans text-xs text-ink/75">
                  No intercepted reactions yet. Any Discord message, DM, GitHub issue, or prod admin action will show up here instead of firing for real.
                </p>
              ) : (
                <ul className="max-h-48 space-y-1.5 overflow-y-auto border-2 border-line bg-surface p-2 font-sans text-xs text-ink">
                  {reactions.map((r) => (
                    <li key={r.id} className="flex items-start gap-2 border-b border-line/40 pb-1 last:border-b-0 last:pb-0">
                      <span className={`shrink-0 border border-line px-1.5 py-0.5 text-[10px] font-bold uppercase ${KIND_STYLE[r.kind] ?? KIND_STYLE.sandbox}`}>
                        {r.kind}
                      </span>
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold text-title">{r.action}</span>: {r.summary}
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
