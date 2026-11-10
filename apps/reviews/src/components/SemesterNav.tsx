import Link from "next/link";
import type { Semester } from "@/db";

/** The semester tabs on top of a dashboard (only shown once there are two or more). */
export function SemesterNav({ semesters, current, href }: { semesters: Semester[]; current: Semester; href: (s: Semester) => string }) {
  if (semesters.length < 2) return null;
  return (
    <nav aria-label="Semesters" className="flex flex-wrap items-center gap-2">
      <span className="font-pixel text-[9px]">SEMESTER</span>
      {semesters.map((s) => (
        <Link
          key={s.id}
          href={href(s)}
          aria-current={s.id === current.id ? "page" : undefined}
          className={`border-2 border-ink px-2.5 py-1 text-xs font-semibold ${s.id === current.id ? "bg-acm text-white" : "bg-white hover:bg-sky"}`}
        >
          {s.name}
          {s.isCurrent ? " · NOW" : ""}
        </Link>
      ))}
    </nav>
  );
}
