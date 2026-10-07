import Link from "next/link";
import type { AuditEntry } from "@/db";
import { describe, IMPORTANT } from "@/lib/activity";

const when = (d: Date) => d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Amman" });

export function ActivityTable({ rows, empty = "no activity yet." }: { rows: AuditEntry[]; empty?: string }) {
  if (rows.length === 0) return <p className="p-5 font-term text-xl">&gt; {empty}</p>;
  return (
    <table className="w-full min-w-[640px] text-sm">
      <thead className="bg-sky font-pixel text-[9px] uppercase">
        <tr>
          <th className="p-3 text-left">When</th>
          <th className="p-3 text-left">Who</th>
          <th className="p-3 text-left">What</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((e) => (
          <tr key={e.id} className={`border-t-2 border-ink/20 align-top ${IMPORTANT.has(e.action) ? "bg-amber/15" : ""}`}>
            <td className="whitespace-nowrap p-3 font-term text-lg">{when(e.at)}</td>
            <td className="whitespace-nowrap p-3">
              <span className={`mr-2 border-2 border-ink px-1 font-pixel text-[8px] ${e.actorType === "admin" ? "bg-navy text-paper" : "bg-acm text-white"}`}>
                {e.actorType === "admin" ? "ADMIN" : "TRAINER"}
              </span>
              {e.actorType === "trainer" && e.actorId ? (
                <Link href={`/admin/trainers/${e.actorId}`} className="font-semibold text-acm-dark hover:underline">{e.actorName}</Link>
              ) : (
                <strong>{e.actorName}</strong>
              )}
            </td>
            <td className="p-3">
              {e.targetType === "lecture" && e.targetId && e.action !== "lecture.delete" ? (
                <Link href={`/admin/lectures/${e.targetId}`} className="hover:underline">{describe(e)}</Link>
              ) : (
                describe(e)
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
