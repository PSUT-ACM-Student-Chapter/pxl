"use client";

import { ClientTabs, type ClientTabItem } from "@/components/ui/ClientTabs";

export type PanelTabItem = Pick<ClientTabItem, "id" | "label" | "content" | "tour">;

/**
 * Client-side tab switcher inside a section, matching Arena's unified Calm Retro tablist style.
 * Only mounts the active panel so expensive/lazy views don't load until clicked.
 */
export function PanelTabs({ label, panels }: { label: string; panels: PanelTabItem[] }) {
  return <ClientTabs label={label} panels={panels} />;
}
