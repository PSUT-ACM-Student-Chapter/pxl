import Link from "next/link";

/** "2026-10" → "OCTOBER 2026". */
export function monthLabel(month: string) {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).toUpperCase();
}

/** "2026-10" → "2026-09" (by = -1) or "2026-11" (by = 1). */
export function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/**
 * Month switcher for the record calendars (/daily, /wrapup): big ◀ / ▶
 * buttons named after the month they go to, and a "jump to" list of every
 * month with records (a plain GET form, so it works without JavaScript).
 */
export function MonthNav({
  month,
  first,
  last,
  path,
  extraParams,
}: {
  month: string;
  first: string;
  last: string;
  path: string;
  extraParams?: Record<string, string>;
}) {
  const months: string[] = [];
  for (let m = last; m >= first; m = shiftMonth(m, -1)) months.push(m);
  const href = (m: string) => {
    const q = new URLSearchParams(extraParams);
    if (m !== last) q.set("month", m);
    const qs = q.toString();
    return qs ? `${path}?${qs}` : path;
  };
  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const short = (m: string) => monthLabel(m).replace(/^(\w{3})\w*/, "$1");

  return (
    <nav aria-label="Months" className="grid grid-cols-2 items-center gap-2 sm:flex sm:justify-between">
      {prev >= first ? (
        <Link href={href(prev)} scroll={false} className="btn btn-ghost justify-self-start !px-3 !py-2 !text-[9px]">
          ◀ {short(prev)}
        </Link>
      ) : (
        <span className="justify-self-start border-2 border-dashed border-ink/30 px-3 py-2 font-pixel text-[9px] text-ink/70">FIRST MONTH</span>
      )}

      <form method="get" action={path} className="order-last col-span-2 flex items-center justify-center gap-2 sm:order-none">
        {extraParams &&
          Object.entries(extraParams).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <label htmlFor={`${path.slice(1)}-month`} className="sr-only">
          Jump to month
        </label>
        <select key={month} id={`${path.slice(1)}-month`} name="month" defaultValue={month} className="field w-auto !py-1.5 font-pixel !text-[10px] text-title">
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m)}
            </option>
          ))}
        </select>
        <button className="btn !px-3 !py-2 !text-[9px]">GO</button>
      </form>

      {next <= last ? (
        <Link href={href(next)} scroll={false} className="btn btn-ghost justify-self-end !px-3 !py-2 !text-[9px]">
          {short(next)} ▶
        </Link>
      ) : (
        <span className="justify-self-end border-2 border-dashed border-ink/30 px-3 py-2 font-pixel text-[9px] text-ink/70">LATEST</span>
      )}
    </nav>
  );
}
