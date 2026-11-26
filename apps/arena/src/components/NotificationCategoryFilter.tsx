"use client";

import { useRouter } from "next/navigation";
import { NOTIFICATION_CATEGORIES, type NotifyCategory } from "@/lib/notify-rules";

export function NotificationCategoryFilter({
  categories,
  selected,
  unreadOnly,
}: {
  categories: NotifyCategory[];
  selected?: NotifyCategory;
  unreadOnly: boolean;
}) {
  const router = useRouter();
  const onChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    const params = new URLSearchParams();
    if (unreadOnly) params.set("filter", "unread");
    if (val) params.set("category", val);
    const qs = params.toString();
    router.push(qs ? `/notifications?${qs}` : "/notifications");
  };

  return (
    <label className="flex items-center gap-2 text-xs">
      <span className="font-pixel text-[8px] uppercase text-ink/70">TOPIC:</span>
      <select
        value={selected ?? ""}
        onChange={onChange}
        aria-label="Filter notifications by topic"
        className="border-2 border-line bg-surface px-2 py-1 text-xs font-medium text-ink"
      >
        <option value="">All topics</option>
        {categories.map((cat) => (
          <option key={cat} value={cat}>
            {NOTIFICATION_CATEGORIES[cat].label}
          </option>
        ))}
      </select>
    </label>
  );
}
