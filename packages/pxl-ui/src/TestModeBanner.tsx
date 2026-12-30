"use client";

import { useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

export type TestReactionItem = {
  id: string;
  kind: string;
  action: string;
  summary: string;
  at: string;
};

const DEFAULT_KIND_STYLE: Record<string, string> = {
  discord: "bg-acm text-white",
  github: "bg-console text-paper",
  admin: "bg-signal text-white",
  training: "bg-phosphor text-console",
  coaching: "bg-navy text-glow",
  duel: "bg-amber text-console",
  moderation: "bg-amber text-console",
  email: "bg-sky text-ink",
  sandbox: "bg-panel text-ink",
};

type FormAction = (formData: FormData) => void | Promise<void>;

export type TestModeBannerShellProps = {
  badge: string;
  summary: ReactNode;
  expiresAtMs: number;
  nowMs: number;
  note?: string;
  maxWidthClassName?: string;
  openDrawerLabel: string;
  closeDrawerLabel?: string;
  hasReturn: boolean;
  returnAction: FormAction;
  returnLabel: string;
  returnHiddenFields?: Record<string, string>;
  deleteAction: FormAction;
  deleteTitle: string;
  deleteMessage: string;
  deleteHiddenFields?: Record<string, string>;
  clearReactionsAction: FormAction;
  clearReactionsTitle?: string;
  clearReactionsMessage?: string;
  clearReactionsHiddenFields?: Record<string, string>;
  reactions: TestReactionItem[];
  emptyReactionsMessage: string;
  kindStyles?: Record<string, string>;
  leftPanel: ReactNode;
};

function PendingTriggerButton({
  onClick,
  className,
  label,
}: {
  onClick: () => void;
  className: string;
  label: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      className={`${className} disabled:cursor-not-allowed disabled:opacity-60`}
    >
      {pending ? "WORKING…" : label}
    </button>
  );
}

function ConfirmActionForm({
  action,
  hiddenFields,
  title,
  message,
  confirmLabel,
  triggerLabel,
  triggerClassName,
}: {
  action: FormAction;
  hiddenFields?: Record<string, string>;
  title: string;
  message: string;
  confirmLabel: string;
  triggerLabel: string;
  triggerClassName: string;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <>
      <form ref={formRef} action={action}>
        {hiddenFields &&
          Object.entries(hiddenFields).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
        <PendingTriggerButton
          onClick={() => setConfirmOpen(true)}
          className={triggerClassName}
          label={triggerLabel}
        />
      </form>
      <Dialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={title}
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setConfirmOpen(false);
                formRef.current?.requestSubmit();
              }}
            >
              {confirmLabel}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink">{message}</p>
      </Dialog>
    </>
  );
}

/**
 * Shared ephemeral Test Account Sandbox banner & reaction inspector drawer
 * used across PXL Arena and PXL Reviews. Uses `@pxl/ui/Dialog` and `@pxl/ui/Button`
 * for destructive confirmations and semantic Calm Retro tokens for light & dark mode contrast.
 */
export function TestModeBannerShell({
  badge,
  summary,
  expiresAtMs,
  nowMs,
  note,
  maxWidthClassName = "max-w-7xl",
  openDrawerLabel,
  closeDrawerLabel = "HIDE CONTROLS ▲",
  hasReturn,
  returnAction,
  returnLabel,
  returnHiddenFields,
  deleteAction,
  deleteTitle,
  deleteMessage,
  deleteHiddenFields,
  clearReactionsAction,
  clearReactionsTitle = "CLEAR TEST REACTIONS",
  clearReactionsMessage = "Clear all intercepted test reactions for this sandbox account? This cannot be undone.",
  clearReactionsHiddenFields,
  reactions,
  emptyReactionsMessage,
  kindStyles,
  leftPanel,
}: TestModeBannerShellProps) {
  const [open, setOpen] = useState(false);
  const minsLeft = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 60_000));
  const timeLabel =
    minsLeft >= 60 ? `${Math.floor(minsLeft / 60)}h ${minsLeft % 60}m left` : `${minsLeft}m left`;
  const styles = kindStyles ? { ...DEFAULT_KIND_STYLE, ...kindStyles } : DEFAULT_KIND_STYLE;

  return (
    <aside aria-label="Test account sandbox" className="border-b-[3px] border-line bg-console text-paper">
      <div className={`mx-auto flex ${maxWidthClassName} flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 font-term text-lg`}>
        <span className="border-2 border-phosphor bg-crt px-2 py-0.5 font-pixel text-[9px] tracking-wider text-phosphor">
          {badge}
        </span>
        <span className="min-w-0 flex-1 text-paper">
          {summary} · <span className="text-amber">{timeLabel}</span>
          {note && <span className="hidden text-paper/75 md:inline"> · {note}</span>}
        </span>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="cursor-pointer border-2 border-glow/60 bg-navy px-2.5 py-0.5 font-sans text-xs font-bold text-glow hover:bg-acm hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
          >
            {open ? closeDrawerLabel : openDrawerLabel}
          </button>

          {hasReturn && (
            <form action={returnAction}>
              {returnHiddenFields &&
                Object.entries(returnHiddenFields).map(([k, v]) => (
                  <input key={k} type="hidden" name={k} value={v} />
                ))}
              <button
                type="submit"
                className="cursor-pointer border-2 border-console bg-phosphor px-2.5 py-0.5 font-sans text-xs font-bold text-console hover:bg-amber focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                {returnLabel}
              </button>
            </form>
          )}

          <ConfirmActionForm
            action={deleteAction}
            hiddenFields={deleteHiddenFields}
            title={deleteTitle}
            message={deleteMessage}
            confirmLabel="DELETE & EXIT"
            triggerLabel="DELETE & EXIT"
            triggerClassName="cursor-pointer border-2 border-console bg-signal px-2.5 py-0.5 font-sans text-xs font-bold text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
          />
        </div>
      </div>

      {open && (
        <div className="border-t-2 border-line bg-panel text-ink">
          <div className={`mx-auto grid ${maxWidthClassName} gap-4 px-4 py-4 md:grid-cols-2`}>
            <div>{leftPanel}</div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-pixel text-[10px] text-title">
                  INTERCEPTED TEST REACTIONS ({reactions.length})
                </h2>
                {reactions.length > 0 && (
                  <ConfirmActionForm
                    action={clearReactionsAction}
                    hiddenFields={clearReactionsHiddenFields}
                    title={clearReactionsTitle}
                    message={clearReactionsMessage}
                    confirmLabel="CLEAR LOG"
                    triggerLabel="Clear log"
                    triggerClassName="cursor-pointer font-sans text-xs font-semibold text-signal hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                  />
                )}
              </div>
              {reactions.length === 0 ? (
                <p className="font-sans text-xs text-ink/75">{emptyReactionsMessage}</p>
              ) : (
                <ul className="max-h-48 space-y-1.5 overflow-y-auto border-2 border-line bg-surface p-2 font-sans text-xs text-ink">
                  {reactions.map((r) => (
                    <li
                      key={r.id}
                      className="flex items-start gap-2 border-b border-line-soft pb-1 last:border-b-0 last:pb-0"
                    >
                      <span
                        className={`shrink-0 border border-line px-1.5 py-0.5 text-[10px] font-bold uppercase ${styles[r.kind] ?? styles.sandbox}`}
                      >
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
