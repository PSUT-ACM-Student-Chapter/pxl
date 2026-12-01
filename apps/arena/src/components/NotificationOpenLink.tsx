"use client";

import Link from "next/link";
import { markReadById } from "@/app/notifications/actions";

/**
 * Link to a notification's target that automatically marks an unread
 * notification as read when clicked, so users don't have to press ✓ separately.
 */
export function NotificationOpenLink({
  id,
  href,
  external = false,
  unread,
  className,
  onClick,
  children,
}: {
  id: string;
  href: string;
  external?: boolean;
  unread: boolean;
  className?: string;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  const handleClick = () => {
    if (unread) void markReadById(id);
    onClick?.();
  };

  if (external) {
    return (
      <a href={href} target="_blank" rel="noreferrer noopener" className={className} onClick={handleClick}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={className} onClick={handleClick}>
      {children}
    </Link>
  );
}
