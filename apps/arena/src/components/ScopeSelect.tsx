"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** One dropdown for "whose scores": everyone or one batch. */
export function ScopeSelect({ value, options }: { value: string; options: { value: string; label: string; group?: string }[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const groups = [...new Set(options.map((o) => o.group ?? ""))];
  return (
    <label className="flex items-center gap-2 font-term text-lg">
      <span>show</span>
      <select
        value={value}
        onChange={(e) => {
          const q = new URLSearchParams(params);
          if (e.target.value === "all") q.delete("scope");
          else q.set("scope", e.target.value);
          q.delete("all");
          q.delete("page");
          router.push(`${pathname}?${q}`);
        }}
        className="field w-auto max-w-52 py-1 font-term text-lg"
      >
        {groups.map((g) =>
          g ? (
            <optgroup key={g} label={g}>
              {options.filter((o) => o.group === g).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </optgroup>
          ) : (
            options.filter((o) => !o.group).map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))
          ),
        )}
      </select>
    </label>
  );
}
