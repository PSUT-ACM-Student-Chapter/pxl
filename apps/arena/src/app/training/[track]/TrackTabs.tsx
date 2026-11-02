"use client";

import { useState } from "react";

// LECTURES / RESOURCES on a track's page: one joined switch, the selected half
// filled. Both lists are already on the page, so switching is instant (no
// reload, no jump); the address keeps ?tab=resources for links and Back.

type Tab = "lectures" | "resources";

export function TrackTabs({ initial, counts, lectures, resources }: { initial: Tab; counts: Record<Tab, number>; lectures: React.ReactNode; resources: React.ReactNode }) {
  const [tab, setTab] = useState<Tab>(initial);
  const pick = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "resources") url.searchParams.set("tab", "resources");
    else url.searchParams.delete("tab");
    window.history.replaceState(window.history.state, "", url);
  };
  const tabs: { id: Tab; label: string }[] = [
    { id: "lectures", label: `📚 LECTURES (${counts.lectures})` },
    { id: "resources", label: `🔗 RESOURCES (${counts.resources})` },
  ];
  return (
    <>
      <div role="tablist" aria-label="Lectures or resources" className="inline-flex border-[3px] border-line shadow-[3px_3px_0_0_var(--color-shadow)]">
        {tabs.map((t, i) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={t.id === tab}
            aria-controls={`panel-${t.id}`}
            onClick={() => pick(t.id)}
            className={`px-4 py-2 font-pixel text-[10px] leading-relaxed ${i > 0 ? "border-l-[3px] border-line" : ""} ${t.id === tab ? "bg-acm text-white" : "bg-surface hover:bg-beige"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="panel-lectures" aria-labelledby="tab-lectures" hidden={tab !== "lectures"}>
        {lectures}
      </div>
      <div role="tabpanel" id="panel-resources" aria-labelledby="tab-resources" hidden={tab !== "resources"}>
        {resources}
      </div>
    </>
  );
}
