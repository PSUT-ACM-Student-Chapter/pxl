"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** A link in the blue top bar; the section you're on is marked (underline bar + aria-current). */
export function HeaderLink({ href, className = "", label, children }: { href: string; className?: string; label?: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const current = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-label={label}
      aria-current={current ? "page" : undefined}
      className={`border-b-[3px] pb-0.5 hover:text-phosphor ${current ? "border-phosphor !text-phosphor" : "border-transparent"} ${className}`}
    >
      {children}
    </Link>
  );
}
