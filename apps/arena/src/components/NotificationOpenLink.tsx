"use client";

import Link from "next/link";
import { markClickedById } from "@/app/notifications/actions";

/**
 * Link to a notification's target that automatically marks the notification
 * as read and clicked when opened, so users don't have to press ✓ separately.
 */
export function NotificationOpenLink({
  id,
  href,
  external = false,
  className,
  onClick,
  children,
}: {
  id: string;
  href: string;
  external?: boolean;
  unread?: boolean;
  className?: string;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  const handleClick = () => {
    void markClickedById(id);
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
