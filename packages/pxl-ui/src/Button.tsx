import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { mergeBlankRel, resolveSafeHref } from "./href";

export type ButtonVariant = "primary" | "secondary" | "selected" | "ghost" | "danger" | "danger-outline";
export type ButtonSize = "sm" | "md" | "icon";

const BASE =
  "inline-flex items-center justify-center gap-2 font-mono font-semibold tracking-[0.02em] rounded-[2px] whitespace-nowrap select-none cursor-pointer transition-[transform,box-shadow,background-color,border-color,color] duration-100 pointer-coarse:min-h-11 pointer-coarse:min-w-11 motion-reduce:transition-none motion-reduce:active:translate-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:opacity-60 disabled:cursor-not-allowed disabled:pointer-events-none";

const VARIANT_CLS: Record<ButtonVariant, string> = {
  primary:
    "border-2 border-control bg-acm text-white shadow-[var(--shadow-pixel-sm)] hover:bg-acm-hover active:translate-x-[2px] active:translate-y-[2px] active:shadow-none",
  secondary:
    "border-2 border-control bg-surface text-ink shadow-[var(--shadow-pixel-sm)] hover:bg-subtle active:translate-x-[2px] active:translate-y-[2px] active:shadow-none",
  selected:
    "border-2 border-acm bg-sky/75 text-title shadow-[var(--shadow-pixel-sm)] hover:bg-sky active:translate-x-[2px] active:translate-y-[2px] active:shadow-none",
  ghost:
    "border-2 border-transparent bg-transparent text-ink/80 hover:bg-subtle hover:text-ink",
  danger:
    "border-2 border-control bg-signal text-white shadow-[var(--shadow-pixel-sm)] hover:opacity-90 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none",
  "danger-outline":
    "border-2 border-signal/70 bg-transparent text-signal hover:bg-signal/10",
};

const SIZE_CLS: Record<ButtonSize, string> = {
  sm: "min-h-8 px-2.5 py-1 text-xs leading-tight",
  md: "min-h-10 px-3.5 py-2 text-xs sm:text-sm leading-tight",
  icon: "min-h-8 min-w-8 p-1.5 text-sm leading-none",
};

/** Build consistent Calm Retro button classes for `<button>`, `<Link>`, or custom form triggers. */
export function buttonClasses({
  variant = "primary",
  size = "md",
  fullWidth = false,
  className = "",
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
} = {}): string {
  return [BASE, VARIANT_CLS[variant], SIZE_CLS[size], fullWidth ? "w-full" : "", className].filter(Boolean).join(" ");
}

export type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  ref?: Ref<HTMLButtonElement>;
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  type?: "button" | "submit" | "reset";
};

/**
 * Unified Calm Retro button primitive.
 * Rule of thumb: max 1 `primary` button per card or section; put extra actions in `<ActionMenu>`.
 */
export function Button({
  variant = "primary",
  size = "md",
  fullWidth = false,
  type = "button",
  className = "",
  children,
  ...rest
}: ButtonProps) {
  return (
    <button type={type} className={buttonClasses({ variant, size, fullWidth, className })} {...rest}>
      {children}
    </button>
  );
}

export type ButtonLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  external?: boolean;
  children: ReactNode;
};

/** Link styled identically to `<Button>`. Rejects unsafe URL schemes and enforces safe `_blank` rel tokens. */
export function ButtonLink({
  href,
  variant = "secondary",
  size = "md",
  fullWidth = false,
  external = false,
  rel,
  target,
  className = "",
  children,
  ...rest
}: ButtonLinkProps) {
  const cls = buttonClasses({ variant, size, fullWidth, className });
  const safe = resolveSafeHref(href);
  if (!safe) {
    return (
      <span aria-disabled="true" className={`${cls} opacity-60 cursor-not-allowed pointer-events-none`}>
        {children}
      </span>
    );
  }
  const isMailto = safe.href.startsWith("mailto:");
  const openExternal = external || safe.external;
  const safeTarget = isMailto ? target : (target ?? (openExternal ? "_blank" : undefined));
  const safeRel = safeTarget === "_blank" ? mergeBlankRel(rel) : rel;

  if (openExternal || isMailto) {
    return (
      <a {...rest} href={safe.href} target={safeTarget} rel={safeRel} className={cls}>
        {children}
      </a>
    );
  }
  return (
    <Link {...rest} href={safe.href} target={safeTarget} rel={safeRel} className={cls}>
      {children}
    </Link>
  );
}
