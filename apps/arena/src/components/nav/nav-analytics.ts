"use client";

import { captureArenaEvent } from "@/components/PostHogAnalytics";
import {
  NAV_GROUP_KEYS,
  sanitizeNavTarget,
  type NavGroupKey,
  type NavLayoutPref,
} from "@/lib/nav-quick-access";

export type { NavLayoutPref };

export type NavSurface = "topbar" | "sidebar" | "drawer";

export function trackNavOpened(props: {
  layout: NavLayoutPref;
  surface: NavSurface;
  group?: string;
}) {
  captureArenaEvent("nav_opened", {
    layout_variant: props.layout,
    surface: props.surface,
    ...(props.group ? { group: props.group } : {}),
  });
}

export function trackNavClicked(props: {
  layout: NavLayoutPref;
  surface: NavSurface;
  targetPath: string;
  group?: string;
  timeOpenMs?: number;
  isPinned?: boolean;
  isRecent?: boolean;
}) {
  const cleanTarget = sanitizeNavTarget(props.targetPath);
  captureArenaEvent("nav_clicked", {
    layout_variant: props.layout,
    surface: props.surface,
    target_path: cleanTarget,
    ...(props.group ? { group: props.group } : {}),
    ...(props.timeOpenMs != null && props.timeOpenMs >= 0
      ? { time_open_ms: Math.min(600_000, Math.round(props.timeOpenMs)) }
      : {}),
    ...(props.isPinned != null ? { is_pinned: props.isPinned } : {}),
    ...(props.isRecent != null ? { is_recent: props.isRecent } : {}),
  });
}

export function trackNavAbandoned(props: {
  layout: NavLayoutPref;
  surface: NavSurface;
  group?: string;
  timeOpenMs?: number;
}) {
  captureArenaEvent("nav_abandoned", {
    layout_variant: props.layout,
    surface: props.surface,
    ...(props.group ? { group: props.group } : {}),
    ...(props.timeOpenMs != null && props.timeOpenMs >= 0
      ? { time_open_ms: Math.min(600_000, Math.round(props.timeOpenMs)) }
      : {}),
  });
}

export function trackNavGroupToggled(props: {
  layout: NavLayoutPref;
  surface: NavSurface;
  group: NavGroupKey;
  open: boolean;
  openGroups: readonly NavGroupKey[];
  trigger: "toggle" | "activity";
}) {
  captureArenaEvent("nav_group_toggled", {
    layout_variant: props.layout,
    surface: props.surface,
    group: props.group,
    open: props.open,
    open_groups: [...props.openGroups],
    open_group_count: props.openGroups.length,
    trigger: props.trigger,
  });
}

export function trackNavStateSnapshot(props: {
  layout: NavLayoutPref;
  openGroups: readonly NavGroupKey[];
  sidebarCollapsed: boolean;
  pinnedCount: number;
  recentCount: number;
}) {
  const openSet = new Set<string>(props.openGroups);
  const groupFlags: Record<string, boolean> = {};
  for (const key of NAV_GROUP_KEYS) {
    groupFlags[`open_${key}`] = openSet.has(key);
  }
  captureArenaEvent("nav_state_snapshot", {
    layout_variant: props.layout,
    open_groups: [...props.openGroups],
    open_group_count: props.openGroups.length,
    ...groupFlags,
    sidebar_collapsed: props.sidebarCollapsed,
    pinned_count: props.pinnedCount,
    recent_count: props.recentCount,
  });
}
