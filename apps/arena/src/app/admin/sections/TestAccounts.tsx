import { asc } from "drizzle-orm";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Window } from "@/components/Window";
import { db, memberKinds, tracks } from "@/db";
import { serverNow } from "@/lib/clock";
import { listActiveTestAccounts } from "@/lib/test-accounts";
import { deleteTestAccountAction, purgeExpiredAction, switchToTestAccount } from "../test-actions";
import { TestAccountsClient } from "./TestAccountsClient";

export async function TestAccounts() {
  const [kinds, trackList, active, now] = await Promise.all([
    db.select({ slug: memberKinds.slug, label: memberKinds.label }).from(memberKinds).orderBy(asc(memberKinds.label)),
    db.select({ slug: tracks.slug, name: tracks.name }).from(tracks).orderBy(asc(tracks.position)),
    listActiveTestAccounts(),
    serverNow(),
  ]);

  return (
    <div className="space-y-6">
      <Window title="CREATE TEST ACCOUNT">
        <p className="mb-4 text-sm text-ink/80">
          Spin up a short-lived, sandboxed test account with prefilled or customized data. Test accounts are hidden from
          public leaderboards, skipped by Codeforces sync, and every prod-affecting admin action or Discord/GitHub call
          is intercepted into the Test Reactions drawer instead of firing for real.
        </p>
        <TestAccountsClient kinds={kinds} tracks={trackList} />
      </Window>

      <Window title={`ACTIVE TEST ACCOUNTS (${active.length})`}>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-ink/70">
              Expired accounts are automatically deleted on the 30-minute sync cron and rejected immediately on login.
            </p>
            <form
              action={async () => {
                "use server";
                await purgeExpiredAction();
              }}
            >
              <ConfirmButton
                title="PURGE EXPIRED TEST ACCOUNTS"
                message="Permanently delete all expired test accounts and their sandbox data? This cannot be undone."
                confirmLabel="PURGE EXPIRED"
                className="btn btn-ghost text-xs"
              >
                PURGE EXPIRED
              </ConfirmButton>
            </form>
          </div>

          {active.length === 0 ? (
            <p className="text-sm text-ink/70">No active test accounts right now.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b-2 border-line font-pixel text-[9px] text-title">
                    <th className="py-2 pr-3">ACCOUNT</th>
                    <th className="py-2 pr-3">ROLE</th>
                    <th className="py-2 pr-3">CF</th>
                    <th className="py-2 pr-3">TIME LEFT</th>
                    <th className="py-2 text-right">ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {active.map((u) => {
                    const mins = u.testExpiresAt ? Math.max(0, Math.ceil((u.testExpiresAt.getTime() - now) / 60_000)) : 0;
                    const left = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
                    return (
                      <tr key={u.id} className="border-b border-ink/15">
                        <td className="py-2 pr-3">
                          <div className="font-semibold">{u.name}</div>
                          <div className="font-mono text-xs text-ink/70">{u.cfHandle ?? u.email}</div>
                        </td>
                        <td className="py-2 pr-3">
                          <span className="border border-line bg-surface px-1.5 py-0.5 text-xs font-semibold">{u.kind}</span>
                          {u.isAdmin && (
                            <span className="ml-1 border border-line bg-signal px-1.5 py-0.5 text-xs font-semibold text-white">admin</span>
                          )}
                          {u.isDeveloper && (
                            <span className="ml-1 border border-line bg-acm px-1.5 py-0.5 text-xs font-semibold text-white">dev</span>
                          )}
                        </td>
                        <td className="py-2 pr-3 font-mono text-xs">
                          {u.cfHandle ? `${u.cfRating ?? "unrated"}` : "unverified"}
                        </td>
                        <td className="py-2 pr-3 font-mono text-xs">{left}</td>
                        <td className="py-2 text-right">
                          <div className="flex justify-end gap-2">
                            <form action={switchToTestAccount}>
                              <input type="hidden" name="id" value={u.id} />
                              <button className="border-2 border-control bg-phosphor px-2 py-0.5 text-xs font-bold text-console hover:bg-amber">
                                SWITCH ▶
                              </button>
                            </form>
                            <form action={deleteTestAccountAction}>
                              <input type="hidden" name="groupId" value={u.testGroupId ?? u.id} />
                              <ConfirmButton
                                message={`Delete test account "${u.name}" and any companion accounts in its group?`}
                                className="border-2 border-control bg-signal px-2 py-0.5 text-xs font-bold text-white hover:opacity-90"
                              >
                                DELETE
                              </ConfirmButton>
                            </form>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Window>
    </div>
  );
}
