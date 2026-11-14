import Link from "next/link";
import { QuestThis } from "@/components/QuestThis";
import { problemUrl } from "@/lib/cf";

/**
 * A suggested problem (Gimme, the TLE sheet): its link with `children` under
 * it, then make it my gitgud, open it in the IDE, or `another` one. With
 * `range`, the gitgud is a range one, so its rating stays hidden until solved.
 */
export function PickCard({ pick, another, range, children }: { pick: { key: string; name: string }; another: string; range?: [number, number]; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <div className="crt px-4 py-3 text-xl">
        <a href={problemUrl(pick.key)} target="_blank" rel="noreferrer" className="text-paper underline hover:text-phosphor">
          {pick.key.replace("-", "")} · {pick.name} ↗
        </a>
        {children}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <QuestThis problemKey={pick.key} range={range} />
        <a href={`/ide/open?problem=${encodeURIComponent(pick.key)}`} className="btn btn-ghost">
          ⌨ OPEN IN PXL IDE
        </a>
        <Link href={another} className="btn btn-ghost">↻ ANOTHER</Link>
      </div>
    </div>
  );
}
