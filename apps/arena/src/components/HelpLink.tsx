"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** "help" in the top bar and footer: opens /help, remembering which page you came from (for bug reports). */
export function HelpLink({ className = "", children }: { className?: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const here = pathname === "/help";
  return (
    <Link
      href={here || pathname === "/" ? "/help" : `/help?from=${encodeURIComponent(pathname)}`}
      aria-current={here ? "page" : undefined}
      className={`${here ? "!text-phosphor" : ""} ${className}`}
    >
      {children}
    </Link>
  );
}
