"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClasses, type ButtonSize, type ButtonVariant } from "./Button";
import { normalizeMenuDividers, resolveSafeHref } from "./href";
import { usePopover } from "./usePopover";

export type ActionMenuItem =
  | {
      kind?: "link";
      id: string;
      label: string;
      href: string;
      icon?: ReactNode;
      external?: boolean;
      danger?: boolean;
      disabled?: boolean;
    }
  | {
      kind: "button";
      id: string;
      label: string;
      onSelect: () => void;
      icon?: ReactNode;
      danger?: boolean;
      disabled?: boolean;
    }
  | {
      kind: "divider";
      id: string;
    };

/**
 * Accessible overflow menu (`⋯`) for secondary, utility, and destructive actions.
 * Keeps cards and table rows uncluttered (max 1–2 visible buttons, everything else here)
 * and mounts menu items lazily only while open so dense tables stay lightweight.
 */
export function ActionMenu({
  label = "More actions",
  items,
  align = "right",
  trigger,
  triggerVariant = "secondary",
  triggerSize = "icon",
  className = "",
}: {
  label?: string;
  items: readonly ActionMenuItem[];
  align?: "left" | "right";
  trigger?: ReactNode;
  triggerVariant?: ButtonVariant;
  triggerSize?: ButtonSize;
  className?: string;
}) {
  const { open, box, panel, id, toggle, close } = usePopover();
  const visibleItems = normalizeMenuDividers(items);

  if (visibleItems.length === 0) return null;

  return (
    <div ref={box} className={`relative inline-block ${className}`.trim()}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
        className={buttonClasses({ variant: triggerVariant, size: triggerSize })}
      >
        {trigger ?? <span aria-hidden>⋯</span>}
      </button>

      {open && (
        <div
          ref={panel}
          id={id}
          role="menu"
          aria-label={label}
          className={`absolute top-full z-40 mt-1.5 min-w-44 max-w-[calc(100vw-1rem)] rounded-[2px] border-2 border-line bg-panel py-1 text-ink shadow-[3px_3px_0_0_var(--color-shadow)] ${
            align === "left" ? "left-0" : "right-0"
          }`}
        >
          {visibleItems.map((item) => {
            if (item.kind === "divider") {
              return <div key={item.id} role="separator" className="my-1 border-t border-line-soft" />;
            }

            const safe = item.kind === "button" ? null : resolveSafeHref(item.href);
            const isDisabled = Boolean(item.disabled || (item.kind !== "button" && !safe));

            const itemCls = `flex min-h-10 sm:min-h-8 w-full items-center gap-2 px-3 py-1.5 text-left font-sans text-sm font-medium transition-colors focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber ${
              isDisabled
                ? "cursor-not-allowed opacity-50 text-ink"
                : item.danger
                  ? "text-signal hover:bg-signal/10"
                  : "text-ink hover:bg-sky/50"
            }`;

            const content = (
              <>
                {item.icon && <span aria-hidden className="w-4 shrink-0 text-center">{item.icon}</span>}
                <span className="truncate">{item.label}</span>
              </>
            );

            if (item.kind === "button") {
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  disabled={isDisabled}
                  onClick={() => {
                    close();
                    item.onSelect();
                  }}
                  className={itemCls}
                >
                  {content}
                </button>
              );
            }

            if (isDisabled || !safe) {
              return (
                <span key={item.id} role="menuitem" aria-disabled="true" className={itemCls}>
                  {content}
                </span>
              );
            }

            const openExternal = item.external || safe.external;
            if (openExternal || safe.href.startsWith("mailto:")) {
              const isMailto = safe.href.startsWith("mailto:");
              return (
                <a
                  key={item.id}
                  href={safe.href}
                  role="menuitem"
                  rel={isMailto ? undefined : "noopener noreferrer"}
                  target={isMailto ? undefined : "_blank"}
                  onClick={close}
                  className={itemCls}
                >
                  {content}
                </a>
              );
            }

            return (
              <Link key={item.id} href={safe.href} role="menuitem" onClick={close} className={itemCls}>
                {content}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
