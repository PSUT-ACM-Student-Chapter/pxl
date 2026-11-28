import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";

// Mirrors the real /u/[handle] layout so transitions feel instant and smooth
// while the server loads profile stats or fetches an external Codeforces user.
export default function Loading() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading profile">
      {/* Header skeleton */}
      <Window title="PROFILE.EXE">
        <div className="flex flex-wrap items-center gap-4">
          <div className="shrink-0 animate-pulse">
            <Pxl mood="think" size={64} />
          </div>
          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="h-6 w-44 animate-pulse rounded-[3px] bg-ink/15" />
              <div className="h-5 w-20 animate-pulse rounded-[3px] bg-ink/10" />
            </div>
            <div className="h-4 w-64 max-w-full animate-pulse rounded-[3px] bg-ink/10" />
            <p className="font-term text-lg text-acm-dark">&gt; fetching rating, solves &amp; insights…</p>
          </div>
          <div className="flex gap-2">
            <div className="h-9 w-28 animate-pulse border-2 border-line/40 bg-surface" />
            <div className="h-9 w-24 animate-pulse border-2 border-line/40 bg-surface" />
          </div>
        </div>
      </Window>

      {/* Tabs skeleton */}
      <div className="flex flex-wrap gap-2">
        {["OVERVIEW", "PROGRESS", "HISTORY", "SOLVES", "CONTESTS"].map((label) => (
          <div key={label} className="h-9 w-28 animate-pulse border-2 border-line/40 bg-surface" />
        ))}
      </div>

      {/* 4-card KPI strip skeleton */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-2 border-[3px] border-line/50 bg-surface p-3">
            <div className="h-3 w-24 animate-pulse rounded-[2px] bg-ink/10" />
            <div className="h-6 w-16 animate-pulse rounded-[3px] bg-ink/15" />
            <div className="h-3.5 w-32 max-w-full animate-pulse rounded-[2px] bg-ink/10" />
          </div>
        ))}
      </div>

      {/* Main chart / table window skeleton */}
      <Window title="LOADING_STATS.DAT">
        <div className="space-y-3">
          <div className="h-44 w-full animate-pulse rounded-[3px] bg-ink/10" />
          <div className="grid grid-cols-3 gap-3">
            <div className="h-4 animate-pulse rounded-[2px] bg-ink/10" />
            <div className="h-4 animate-pulse rounded-[2px] bg-ink/10" />
            <div className="h-4 animate-pulse rounded-[2px] bg-ink/10" />
          </div>
        </div>
      </Window>
    </div>
  );
}
