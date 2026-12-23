import { LinkTabs, type TabLink } from "@/components/ui/Tabs";

export type { TabLink };

/**
 * A page's tabs: links (so each tab has its own address), scrolling sideways
 * on phones. With `wrap`, they wrap onto more lines from tablet width instead.
 */
export function Tabs({ label, tabs, tour, wrap = false }: { label: string; tabs: TabLink[]; tour?: string; wrap?: boolean }) {
  return <LinkTabs label={label} tabs={tabs} tour={tour} wrap={wrap} />;
}
