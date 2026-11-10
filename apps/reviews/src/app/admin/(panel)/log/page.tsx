import Link from "next/link";
import { ActivityTable } from "@/components/ActivityTable";
import { Window } from "@/components/Window";
import { activity, CATEGORIES, logActors, type Category } from "@/lib/activity";

export default async function ActivityLogPage({ searchParams }: PageProps<"/admin/log">) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);
  const who = one(sp.who);
  const trainerFilter = one(sp.trainer);
  const type = one(sp.type);
  const category = type && type in CATEGORIES ? (type as Category) : undefined;
  const page = Number(one(sp.page) ?? 1) || 1;
  const uuid = /^[0-9a-f-]{36}$/i;
  const [log, actors] = await Promise.all([
    activity({
      actorId: who && uuid.test(who) ? who : undefined,
      trainerId: trainerFilter && uuid.test(trainerFilter) ? trainerFilter : undefined,
      category,
      page,
    }),
    logActors(),
  ]);
  const link = (p: number) =>
    `/admin/log?${new URLSearchParams({ ...(who ? { who } : {}), ...(trainerFilter ? { trainer: trainerFilter } : {}), ...(category ? { type: category } : {}), page: String(p) })}`;

  return (
    <div className="space-y-6">
      <h1 className="font-pixel text-base text-navy">Activity log</h1>
      <p className="max-w-prose text-sm">
        Everything admins and trainers do, newest first. Student reviews are never logged, so this can&apos;t reveal who
        reviewed. Important changes (deletions, revoked access, attendance changes, hidden comments) are highlighted.
      </p>

      <form className="flex flex-wrap items-end gap-3" action="/admin/log">
        <div className="space-y-1">
          <label htmlFor="who" className="label block">Who</label>
          <select id="who" name="who" defaultValue={who ?? ""} className="field !w-auto">
            <option value="">Everyone</option>
            {actors.map((a) => (
              <option key={a.id ?? a.name} value={a.id ?? ""}>
                {a.type === "admin" ? "Admin" : "Trainer"}: {a.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="type" className="label block">Type</label>
          <select id="type" name="type" defaultValue={category ?? ""} className="field !w-auto">
            <option value="">All</option>
            {Object.entries(CATEGORIES).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
        <button className="btn btn-ghost">FILTER</button>
        {trainerFilter && <input type="hidden" name="trainer" value={trainerFilter} />}
        {(who || category || trainerFilter) && <Link href="/admin/log" className="font-term text-lg text-acm-dark underline">clear</Link>}
      </form>

      <Window title={`ACTIVITY.LOG (${log.total})`} bodyClassName="overflow-x-auto">
        <ActivityTable rows={log.rows} />
      </Window>

      {log.pages > 1 && (
        <nav className="flex items-center gap-3 font-term text-xl">
          {log.page > 1 && <Link href={link(log.page - 1)} className="btn btn-ghost !px-3 !py-2 !text-[10px]">◀ NEWER</Link>}
          <span>page {log.page} / {log.pages}</span>
          {log.page < log.pages && <Link href={link(log.page + 1)} className="btn btn-ghost !px-3 !py-2 !text-[10px]">OLDER ▶</Link>}
        </nav>
      )}
    </div>
  );
}
