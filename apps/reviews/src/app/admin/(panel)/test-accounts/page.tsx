import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { Window } from "@/components/Window";
import { requireAdmin } from "@/lib/auth";
import { listActiveTestAccounts } from "@/lib/test-accounts";
import {
  deleteReviewsTestAction,
  purgeReviewsTestAction,
  switchReviewsTestAction,
} from "../../test-actions";
import { TestAccountsClient } from "./TestAccountsClient";

export default async function ReviewsTestAccountsPage() {
  await requireAdmin();
  const active = await listActiveTestAccounts();
  const rows = [
    ...active.trainers.map((t) => ({ ...t, role: "trainer" as const })),
    ...active.admins.map((a) => ({ ...a, role: "admin" as const })),
  ];

  return (
    <div className="space-y-6">
      <Window title="TEST ACCOUNTS (SANDBOX)">
        <p className="mb-4 text-sm text-ink/80">
          Create short-lived test trainer or admin accounts with prefilled or customized lectures and anonymous reviews.
          Test trainers are excluded from real semester stats, moderation counts, and global CSV exports; test admins
          log intercepted reactions instead of mutating production data.
        </p>
        <TestAccountsClient />
      </Window>

      <Window title={`ACTIVE TEST ACCOUNTS (${rows.length})`}>
        <div className="space-y-3">
          <div className="flex justify-end">
            <form action={purgeReviewsTestAction}>
              <ConfirmSubmit
                label="PURGE EXPIRED"
                title="PURGE_TEST.EXE"
                message="Permanently delete all expired test accounts and their sandbox lectures, reviews, and reactions? This cannot be undone."
                confirmLabel="PURGE EXPIRED"
                className="btn btn-ghost !px-3 !py-1.5 !text-[10px]"
              />
            </form>
          </div>

          {rows.length === 0 ? (
            <p className="text-sm text-ink/70">No active test accounts right now.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b-2 border-ink font-pixel text-[9px] text-navy">
                    <th className="py-2 pr-3">ACCOUNT</th>
                    <th className="py-2 pr-3">ROLE</th>
                    <th className="py-2 pr-3">EXPIRES</th>
                    <th className="py-2 text-right">ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.role}-${r.id}`} className="border-b border-ink/15">
                      <td className="py-2 pr-3">
                        <div className="font-semibold">{r.name}</div>
                        <div className="font-mono text-xs text-ink/70">{r.email}</div>
                      </td>
                      <td className="py-2 pr-3">
                        <span className="border border-ink bg-paper px-1.5 py-0.5 text-xs font-bold uppercase">
                          {r.role}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono text-xs">
                        {r.testExpiresAt ? r.testExpiresAt.toISOString().slice(11, 19) + " UTC" : "—"}
                      </td>
                      <td className="py-2 text-right">
                        <div className="flex justify-end gap-2">
                          <form action={switchReviewsTestAction}>
                            <input type="hidden" name="id" value={r.id} />
                            <input type="hidden" name="role" value={r.role} />
                            <button className="border-2 border-ink bg-phosphor px-2 py-0.5 text-xs font-bold text-ink hover:bg-amber">
                              SWITCH ▶
                            </button>
                          </form>
                          <form action={deleteReviewsTestAction}>
                            <input type="hidden" name="groupId" value={r.testGroupId ?? r.id} />
                            <ConfirmSubmit
                              label="DELETE"
                              title="DELETE_TEST.EXE"
                              message={`Permanently delete test account "${r.name}" and all of its sandbox lectures, reviews, and reactions? This cannot be undone.`}
                              confirmLabel="DELETE TEST ACCOUNT"
                              className="border-2 border-ink bg-signal px-2 py-0.5 text-xs font-bold text-white hover:opacity-90"
                            />
                          </form>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Window>
    </div>
  );
}
