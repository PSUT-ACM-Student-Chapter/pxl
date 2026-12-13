"use client";

import Link from "next/link";
import { markClickedById } from "@/app/notifications/actions";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { sanitizePostHogPath } from "@/lib/posthog";

/**
 * Link to a notification's target that automatically marks the notification
 * as read and clicked when opened, so users don't have to press ✓ separately.
 */
export function NotificationOpenLink({
  id,
  href,
  category,
  surface = "inbox",
  wasUnread,
  external = false,
  className,
  onClick,
  children,
}: {
  id: string;
  href: string;
  category?: string;
  surface?: "inbox" | "home";
  wasUnread?: boolean;
  external?: boolean;
  className?: string;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  const handleClick = () => {
    captureArenaEvent("notification_clicked", {
      category: category ?? "unknown",
      surface,
      target_path: sanitizePostHogPath(href),
      was_unread: Boolean(wasUnread),
    });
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
