import type { ReactNode } from "react";
import { PageHeader, type BreadcrumbItem } from "@pxl/ui";
import { ContestStatusBadge, type IcpcContestStatus } from "./ContestStatusBadge";

/**
 * Unified ICPC workspace header built on `@pxl/ui/PageHeader` and `<ContestStatusBadge>`.
 * Provides consistent breadcrumbs, status pills, and right-aligned actions across
 * Contest Hub, Balloon Runner, Print Queue, Seat Map, and Submission Detail views.
 */
export function IcpcWorkspaceHeader({
  title,
  subtitle,
  status,
  isFrozen = false,
  upsolvingActive = false,
  extraBadges,
  breadcrumbs,
  actions,
  icon,
  className = "",
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  status?: IcpcContestStatus;
  isFrozen?: boolean;
  upsolvingActive?: boolean;
  extraBadges?: ReactNode;
  breadcrumbs?: readonly BreadcrumbItem[];
  actions?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <PageHeader
      title={title}
      subtitle={subtitle}
      icon={icon}
      breadcrumbs={breadcrumbs}
      actions={actions}
      className={className}
      badge={
        status || extraBadges ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {status && (
              <ContestStatusBadge
                status={status}
                isFrozen={isFrozen}
                upsolvingActive={upsolvingActive}
              />
            )}
            {extraBadges}
          </div>
        ) : undefined
      }
    />
  );
}
