import Link from "next/link";
import { PaginationLinks } from "@/components/PaginationLinks";
import { Window } from "@/components/Window";
import { adminLogActions, recentAdminLog } from "@/lib/admin";
import { paginate } from "@/lib/pagination";
import { dateTimeFmt } from "@/components/format";

const LOG_PER_PAGE = 30;

type Entry = Awaited<ReturnType<typeof recentAdminLog>>[number];

/** Log entries as a list: when, who, what, to whom. */
export function LogList({ entries, compact = false }: { entries: Entry[]; compact?: boolean }) {
  if (!entries.length) return <p className="font-term text-xl text-ink/70">&gt; nothing logged yet.</p>;
  return (
    <ol className="divide-y-2 divide-ink/10">
      {entries.map((e) => (
        <li key={e.id} className="grid gap-x-3 py-1.5 text-sm sm:grid-cols-[8.5rem_1fr]">
          <time dateTime={e.at.toISOString()} className="font-term text-base text-ink/70">
            {dateTimeFmt.format(e.at)}
          </time>
          <span className="min-w-0">
            <span className="font-semibold">{e.adminLabel}</span> <code className="bg-sky/60 px-1 text-xs">{e.action}</code>
            {e.target && <span className="break-words"> · {e.target}</span>}
            {!compact && e.detail && <span className="block break-words text-xs text-ink/75">{e.detail}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Everything admins did, newest first, filterable by action. */
export async function Log({ action, page = 1 }: { action: string; page?: number }) {
  const actions = await adminLogActions();
  const chosen = actions.includes(action) ? action : "";
  const entries = await recentAdminLog({ limit: 300, action: chosen || undefined });
  const paged = paginate(entries, page, LOG_PER_PAGE);
  const pageHref = (p: number) => {
    const q = new URLSearchParams({ section: "system", tab: "log" });
    if (chosen) q.set("action", chosen);
    if (p > 1) q.set("page", String(p));
    return `/admin?${q}`;
  };
  return (
    <Window title="ACTIVITY_LOG">
      <form method="get" action="/admin" className="mb-4 flex flex-wrap items-end gap-3">
        <input type="hidden" name="section" value="system" />
        <input type="hidden" name="tab" value="log" />
        <div>
          <label htmlFor="log-action" className="label block">
            Show
          </label>
          <select id="log-action" name="action" defaultValue={chosen} className="field mt-1 w-auto">
            <option value="">every action</option>
            {actions.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
        <button className="btn !py-2">FILTER</button>
        {chosen && (
          <Link href="/admin?section=system&tab=log" className="chip">
            CLEAR
          </Link>
        )}
      </form>
      <p className="mb-2 font-term text-lg text-ink/75">&gt; the latest {entries.length} entries. every admin action is recorded here.</p>
      <LogList entries={paged.items} />
      <PaginationLinks page={paged.page} total={paged.total} pageSize={LOG_PER_PAGE} hrefFor={pageHref} itemLabel="entries" />
    </Window>
  );
}
