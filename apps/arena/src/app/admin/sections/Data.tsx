import { Window } from "@/components/Window";
import { lastSyncedLabel, seasonStart } from "@/lib/boards";
import { getProdDeployPauseState } from "@/lib/prod-deploy-pause";
import { dayKey } from "@/lib/scoring";
import { ProdDeployPauseForm, SeasonForm, SyncForm } from "../forms";

const REPO = "https://github.com/PSUT-ACM-Student-Chapter/pxl-arena";

/** Codeforces sync, the season start, backups, deploy freeze and exports (admins only for CSV & deploy freeze). */
export async function Data({ admin }: { admin: boolean }) {
  const [synced, season, prodDeployPause] = await Promise.all([
    lastSyncedLabel(),
    seasonStart(),
    admin ? getProdDeployPauseState() : Promise.resolve(null),
  ]);
  return (
    <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
      {admin && prodDeployPause && (
        <Window title="PROD_DEPLOY.LOCK" className="md:col-span-2">
          <p className="mb-3 text-sm">
            Pause the daily scheduled 15:00 Amman production auto-deploy (<code>arena-prod.yml</code>) during live ICPC contests or exams so the server never restarts mid-event. Manual GitHub Actions runs still work when needed.
          </p>
          <ProdDeployPauseForm
            paused={prodDeployPause.paused}
            updatedAt={prodDeployPause.updatedAt}
            updatedBy={prodDeployPause.updatedBy}
            reason={prodDeployPause.reason}
          />
        </Window>
      )}
      <Window title="SYNC.EXE">
        <p className="mb-1 font-term text-xl">&gt; {synced}</p>
        <p className="mb-3 text-sm">
          Syncs run on their own every 30 minutes (and fully once a day). Run one now after adding many members or if the boards look stale.
        </p>
        <SyncForm />
      </Window>
      <Window title="SEASON.CFG">
        <p className="mb-3 text-sm">&quot;Most improved&quot; counts rating gained since this date. Clear it to use the automatic semester start.</p>
        <SeasonForm current={dayKey(season)} />
      </Window>
      <Window title="BACKUPS">
        <p className="mb-3 text-sm">
          The whole database is backed up on the 1st of every month and kept for 90 days. Download one, or run a backup now, from GitHub Actions.
        </p>
        <a href={`${REPO}/actions/workflows/backup.yml`} target="_blank" rel="noreferrer" className="btn btn-ghost">
          BACKUPS ON GITHUB ↗
        </a>
      </Window>
      {admin && (
        <Window title="EXPORT">
          <p className="mb-3 text-sm">Every member as a spreadsheet (handle, name, email, type, batch, status, rating, joined). Contains emails: keep it private.</p>
          <a href="/admin/export" className="btn btn-ghost">
            ⇩ DOWNLOAD MEMBERS CSV
          </a>
        </Window>
      )}
    </div>
  );
}
