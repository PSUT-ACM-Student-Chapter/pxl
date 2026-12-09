import Link from "next/link";
import { Window } from "@/components/Window";
import { tleRows } from "@/lib/tle-legacy";
import { TleAssignForm, TleImportForm, TleMatchButton } from "../forms";

/** GIT GUD points from the retired TLE Discord bot: upload the export, see who got theirs, hand out the rest. */
export async function TlePoints() {
  const rows = await tleRows();
  const open = rows.filter((r) => !r.row.claimedBy);
  const gp = (list: typeof rows) => list.reduce((s, r) => s + r.row.gp, 0);

  return (
    <div className="space-y-6">
      <Window title="IMPORT_TLE.EXE">
        <p className="mb-3 text-sm">
          Each person&apos;s solves on the old bot become one solved GIT GUD quest, worth the Arena&apos;s base GP for those problems (no bonuses).
          It counts for all-time GP, level and the shop, never for weekly or monthly boards. Members get theirs automatically when their
          Discord account or Codeforces handle matches, now or when they register later.
        </p>
        <TleImportForm />
      </Window>
      {rows.length > 0 && (
        <Window title={`TLE_POINTS (${rows.length - open.length}/${rows.length} CLAIMED)`}>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <p className="font-term text-lg">
              {gp(rows) - gp(open)} of {gp(rows)} GP given · {open.length} waiting
            </p>
            {open.length > 0 && <TleMatchButton />}
          </div>
          <ul className="divide-y-2 divide-ink/10">
            {rows.map(({ row, handle, email }) => (
              <li key={row.discordId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
                <span className="font-pixel text-[9px]">{row.handles.join(", ") || "no handle"}</span>
                <span className="font-term text-base text-ink/75">
                  {row.solved} solve{row.solved === 1 ? "" : "s"} · {row.gp} GP · Discord {row.discordId}
                </span>
                {row.claimedBy ? (
                  <Link href={handle ? `/u/${handle}` : `/admin?section=people&q=${encodeURIComponent(email ?? "")}`} className="chip ml-auto">
                    → {handle ?? email}
                  </Link>
                ) : (
                  <div className="w-full sm:ml-auto sm:w-80">
                    <TleAssignForm discordId={row.discordId} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Window>
      )}
    </div>
  );
}
