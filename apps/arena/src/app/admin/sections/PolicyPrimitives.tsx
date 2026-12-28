"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { searchPolicyMembersAction, type PolicyMemberHit } from "../policy-actions";

export const POLICY_APP_LABELS: Record<string, string> = {
  all: "All apps",
  arena: "Arena",
  reviews: "Reviews",
  ide: "IDE",
  analytics: "Analytics",
  site: "Site",
};

export const EXPERIMENT_SEGMENT_COLORS = [
  "bg-acm",
  "bg-phosphor",
  "bg-amber",
  "bg-grape",
  "bg-signal",
] as const;

/**
 * Calm Retro right-side slide-over drawer built on native `<dialog>`.
 * Handles Escape, backdrop click without drag misfire, focus restoration,
 * sticky header/footer, and light/dark Calm Retro tokens.
 */
export function PolicyDrawer({
  open,
  onClose,
  title,
  subtitle,
  footer,
  wide = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  footer?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pointerStartedOnBackdrop = useRef(false);
  const titleId = useId();
  const subId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (prevFocused && prevFocused.isConnected) prevFocused.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        pointerStartedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pointerStartedOnBackdrop.current && e.target === e.currentTarget) {
          onClose();
        }
        pointerStartedOnBackdrop.current = false;
      }}
      className="fixed inset-0 m-0 ml-auto h-dvh max-h-dvh w-full max-w-none bg-transparent p-0 text-ink backdrop:bg-console/55 sm:w-auto"
    >
      <div
        className={`ml-auto flex h-full w-full flex-col border-l-2 border-line bg-surface text-left shadow-[var(--shadow-pixel)] ${
          wide ? "sm:w-[34rem]" : "sm:w-[29rem]"
        }`}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b-2 border-line-soft bg-panel px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-base font-semibold text-title">
              {title}
            </h2>
            {subtitle && (
              <p id={subId} className="mt-0.5 truncate text-xs text-ink/70">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="inline-flex min-h-8 min-w-8 shrink-0 cursor-pointer items-center justify-center rounded-[2px] border border-line/35 bg-surface px-2 font-mono text-xs font-bold text-ink transition-colors pointer-coarse:min-h-11 pointer-coarse:min-w-11 hover:border-signal hover:bg-signal hover:text-white focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
          >
            ✕
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>

        {footer && (
          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t-2 border-line-soft bg-panel px-5 py-3.5">
            {footer}
          </footer>
        )}
      </div>
    </dialog>
  );
}

/** Accessible Calm Retro on/off switch with high light/dark contrast and expanded coarse touch target. */
export function PolicySwitch({
  checked,
  disabled = false,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 transition-colors pointer-coarse:before:absolute pointer-coarse:before:-inset-2.5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-wait disabled:opacity-60 ${
        checked ? "border-acm-dark bg-acm" : "border-line/50 bg-line/20 dark:bg-line/45"
      }`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-4 w-4 rounded-full bg-white ring-1 ring-line/25 shadow-xs transition-transform ${
          checked ? "translate-x-5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

/** Quiet inline status feedback banner inside Policy tabs. */
export function PolicyNotice({
  notice,
  onDismiss,
}: {
  notice: { ok: boolean; text: string } | null;
  onDismiss: () => void;
}) {
  if (!notice) return null;
  return (
    <div
      role={notice.ok ? "status" : "alert"}
      className={`flex items-center justify-between gap-3 rounded-[2px] border-2 px-3.5 py-2 text-xs font-medium ${
        notice.ok
          ? "border-phosphor/70 bg-surface text-ink"
          : "border-signal bg-signal/10 text-ink"
      }`}
    >
      <span className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className={`inline-block h-2 w-2 shrink-0 rounded-full ${notice.ok ? "bg-phosphor" : "bg-signal"}`}
        />
        {notice.text}
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss message"
        className="inline-flex min-h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] font-mono text-xs text-ink/70 hover:text-ink pointer-coarse:min-h-10 pointer-coarse:min-w-10 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
      >
        ✕
      </button>
    </div>
  );
}

export type PolicyDotTone = "live" | "accent" | "warning" | "danger" | "muted";

const DOT_TONE_CLS: Record<PolicyDotTone, string> = {
  live: "bg-phosphor",
  accent: "bg-acm",
  warning: "bg-amber",
  danger: "bg-signal",
  muted: "bg-ink/35",
};

/** Unified status indicator dot used across Features, Experiments, Roles, and Check Access. */
export function PolicyStatusDot({
  tone,
  size = "md",
}: {
  tone: PolicyDotTone;
  size?: "sm" | "md";
}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 rounded-full ${size === "sm" ? "h-2 w-2" : "h-2.5 w-2.5"} ${DOT_TONE_CLS[tone]}`}
    />
  );
}

/** Unified single-row toolbar shared across all Policy tabs. */
export function PolicyToolbar({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2.5">{children}</div>;
}

/** Unified section heading + bordered Calm Retro surface shared across all Policy tabs. */
export function PolicySection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-ink/65">
          {title}
        </h3>
        {action}
      </div>
      <div className="overflow-hidden rounded-[2px] border-2 border-line bg-surface">{children}</div>
    </section>
  );
}

/** Unified segmented control used across Roles, Check Access, and Policy drawers. */
export function PolicySegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: readonly { value: T; label: string; badge?: string }[];
  onChange: (next: T) => void;
  ariaLabel?: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex max-w-full overflow-x-auto whitespace-nowrap rounded-[2px] border-2 border-line-soft bg-panel text-xs"
    >
      {options.map((opt, idx) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={`cursor-pointer px-3 py-1.5 font-medium transition-colors pointer-coarse:min-h-10 focus-visible:outline-3 focus-visible:outline-offset-[-3px] focus-visible:outline-amber ${
              idx > 0 ? "border-l border-line-soft" : ""
            } ${active ? "bg-acm text-white" : "text-ink/80 hover:text-title"}`}
          >
            {opt.label}
            {opt.badge && <span className="ml-1.5 font-mono opacity-80">{opt.badge}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Debounced member autocomplete combobox backed by `searchPolicyMembersAction`.
 * Supports ARIA combobox navigation, stops Escape propagation while open so parent dialogs
 * remain open, avoids re-opening right after picking a result, and shows an explicit empty state.
 */
export function MemberSearchInput({
  id,
  value,
  onChange,
  onSelect,
  placeholder = "Search by handle, name, or email...",
  disabled = false,
}: {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  onSelect: (member: PolicyMemberHit) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const listboxId = useId();
  const [hits, setHits] = useState<PolicyMemberHit[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const seqRef = useRef(0);
  const skipNextEffectRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (skipNextEffectRef.current) {
      skipNextEffectRef.current = false;
      return;
    }
    const q = value.trim();
    if (q.length < 2) {
      seqRef.current += 1;
      const clearTimer = window.setTimeout(() => {
        setHits([]);
        setHasSearched(false);
        setLoading(false);
      }, 0);
      return () => window.clearTimeout(clearTimer);
    }
    const seq = ++seqRef.current;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await searchPolicyMembersAction(q);
        if (seq === seqRef.current) {
          setHits(res);
          setHasSearched(true);
          setActiveIdx(-1);
          setOpen(true);
        }
      } catch {
        if (seq === seqRef.current) {
          setHits([]);
          setHasSearched(true);
        }
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    }, 180);
    return () => {
      seqRef.current += 1;
      window.clearTimeout(timer);
    };
  }, [value]);

  useEffect(() => {
    function handleOutside(ev: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  function pick(member: PolicyMemberHit) {
    skipNextEffectRef.current = true;
    seqRef.current += 1;
    setOpen(false);
    setHits([]);
    setHasSearched(false);
    onSelect(member);
  }

  const showDropdown = open && value.trim().length >= 2 && (hits.length > 0 || (hasSearched && !loading));

  return (
    <div ref={containerRef} className="relative min-w-0 flex-1">
      <input
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showDropdown}
        aria-controls={showDropdown ? listboxId : undefined}
        aria-activedescendant={
          showDropdown && activeIdx >= 0 && hits[activeIdx]
            ? `${listboxId}-opt-${hits[activeIdx].id}`
            : undefined
        }
        value={value}
        disabled={disabled}
        autoComplete="off"
        placeholder={placeholder}
        onFocus={() => {
          if (hits.length > 0) setOpen(true);
        }}
        onChange={(e) => {
          skipNextEffectRef.current = false;
          onChange(e.target.value);
          if (e.target.value.trim().length >= 2) setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && showDropdown) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            return;
          }
          if (!showDropdown || hits.length === 0) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActiveIdx((i) => (i + 1) % hits.length);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActiveIdx((i) => (i <= 0 ? hits.length - 1 : i - 1));
          } else if (e.key === "Enter" && activeIdx >= 0 && hits[activeIdx]) {
            e.preventDefault();
            pick(hits[activeIdx]);
          }
        }}
        className="field w-full !py-1.5 text-sm"
      />
      {loading && (
        <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 font-mono text-[11px] text-ink/55">
          …
        </span>
      )}
      {showDropdown && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-[2px] border-2 border-line bg-surface py-1 shadow-[var(--shadow-pixel-sm)]"
        >
          {hits.length === 0 ? (
            <li className="px-3 py-2 text-xs text-ink/65">No members found.</li>
          ) : (
            hits.map((m, idx) => (
              <li
                key={m.id}
                id={`${listboxId}-opt-${m.id}`}
                role="option"
                aria-selected={idx === activeIdx}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(m);
                }}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                  idx === activeIdx ? "bg-sky/60 text-title" : "text-ink hover:bg-panel"
                }`}
              >
                <span className="min-w-0 truncate">
                  <strong className="font-semibold text-title">{m.handle ?? m.name}</strong>
                  {m.handle && <span className="ml-1.5 text-ink/70">{m.name}</span>}
                </span>
                {m.batch && <span className="shrink-0 font-mono text-[11px] text-ink/60">{m.batch}</span>}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
