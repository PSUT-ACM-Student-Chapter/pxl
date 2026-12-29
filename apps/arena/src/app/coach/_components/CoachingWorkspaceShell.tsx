import Link from "next/link";
import type { ReactNode } from "react";
import { type MenuGroup, SideMenu, WithSideMenu } from "@/components/SideMenu";
import { Tabs } from "@/components/Tabs";
import { Badge, type BadgeTone, PageHeader, type BreadcrumbItem } from "@/components/ui";
import { rankInk } from "@/lib/scoring";

export type SwitcherEntity =
  | { kind: "solo"; key: string; label: string; rating: number | null; href: string }
  | { kind: "team"; key: string; label: string; contestLabel: string | null; href: string };

/**
 * Shared 5-tab Coaching Workspace Shell used by both `/coach/[handle]` (1:1 & Self-Coach)
 * and `/coach/teams/[slug]` (Team Coaching). Keeps header hierarchy, cross-entity switching,
 * desktop SideMenu, and mobile horizontal Tabs 100% consistent and uncrowded.
 */
export function CoachingWorkspaceShell({
  breadcrumbs,
  title,
  subtitle,
  icon,
  roleLabel,
  roleTone = "accent",
  extraBadges,
  actions,
  switcher,
  currentEntityKey,
  menuGroups,
  currentTab,
  tabHref,
  tourAnchor,
  children,
}: {
  breadcrumbs: BreadcrumbItem[];
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  roleLabel?: string;
  roleTone?: BadgeTone;
  extraBadges?: ReactNode;
  actions?: ReactNode;
  switcher?: SwitcherEntity[];
  currentEntityKey?: string;
  menuGroups: MenuGroup[];
  currentTab: string;
  tabHref: (tabId: string) => string;
  tourAnchor?: string;
  children: ReactNode;
}) {
  const flatItems = menuGroups.flatMap((g) => g.items);

  return (
    <div className="space-y-5">
      <div data-focus-hide="true" className="space-y-5">
        <PageHeader
          breadcrumbs={breadcrumbs}
          icon={icon}
          title={title}
          subtitle={subtitle}
          badge={
            roleLabel || extraBadges ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                {roleLabel && <Badge tone={roleTone}>{roleLabel}</Badge>}
                {extraBadges}
              </span>
            ) : undefined
          }
          actions={actions}
        />

        {/* Cross-entity switcher: jump between 1:1 trainees and coached teams in 1 click */}
        {switcher && switcher.length > 1 && (
          <nav
            aria-label="Switch coached student or team"
            className="flex flex-wrap items-center gap-1.5 rounded-[2px] border-2 border-line-soft bg-panel/70 px-3 py-2"
          >
            <span className="mr-1 font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/65">
              Switch:
            </span>
            {switcher.map((item) => {
              const active = item.key === currentEntityKey;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? "border-line bg-navy text-paper shadow-[2px_2px_0_0_var(--color-shadow)]"
                      : "border-line-soft bg-surface text-ink hover:border-line hover:bg-sky/35"
                  }`}
                >
                  <span aria-hidden className="text-[11px] opacity-80">
                    {item.kind === "team" ? "👥" : "👤"}
                  </span>
                  <span
                    style={
                      !active && item.kind === "solo" && item.rating
                        ? { color: rankInk(item.rating) }
                        : undefined
                    }
                  >
                    {item.label}
                  </span>
                  {item.kind === "team" && item.contestLabel && (
                    <span className={`font-mono text-[10px] ${active ? "text-paper/80" : "text-ink/60"}`}>
                      · {item.contestLabel}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        )}
      </div>

      {flatItems.length > 1 ? (
        <WithSideMenu
          menu={
            <div className="hidden lg:block" data-tour={tourAnchor}>
              <SideMenu label="Workspace sections" groups={menuGroups} current={currentTab} href={tabHref} />
            </div>
          }
        >
          <div data-focus-hide="true" className="lg:hidden">
            <Tabs
              label="Workspace sections"
              tour={tourAnchor}
              tabs={flatItems.map((t) => ({
                href: tabHref(t.id),
                icon: t.icon,
                label: t.label,
                current: t.id === currentTab,
              }))}
            />
          </div>
          <div className="space-y-5">{children}</div>
        </WithSideMenu>
      ) : (
        <div className="space-y-5">{children}</div>
      )}
    </div>
  );
}
