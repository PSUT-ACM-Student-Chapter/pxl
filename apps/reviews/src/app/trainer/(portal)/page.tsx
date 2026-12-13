import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { Window } from "@/components/Window";
import { TrainerDashboard } from "@/components/portal/TrainerDashboard";
import { purgeReviewsTrashFormAction, restoreReviewsTrashFormAction } from "@/app/admin/trash-actions";
import { requireTrainer } from "@/lib/auth";
import { semesterFor, trainerSemesters } from "@/lib/semesters";
import { REVIEWS_TRASH_RETENTION_DAYS, reviewsTrashDaysLeft } from "@/lib/trash";
import { listTrainerTrashedLectures } from "@/lib/trash-server";

export default async function TrainerHome({ searchParams }: PageProps<"/trainer">) {
  const me = await requireTrainer();
  const [semester, semesters, trashedLectures] = await Promise.all([
    semesterFor((await searchParams).semester),
    trainerSemesters(me.id),
    listTrainerTrashedLectures(me.id),
  ]);
  const nowMs = new Date().getTime();
  return (
    <div className="space-y-6">
      <TrainerDashboard trainer={me} portal="trainer" semester={semester} semesters={semesters} />
      {trashedLectures.length > 0 && (
        <Window title={`LECTURE TRASH (${trashedLectures.length})`}>
          <p className="mb-3 text-xs text-ink/75">
            Deleted lectures stay in Trash for {REVIEWS_TRASH_RETENTION_DAYS} days before automatic permanent deletion.
          </p>
          <ul className="divide-y-2 divide-ink/15 border-2 border-ink bg-surface">
            {trashedLectures.map((l) => {
              const daysLeft = l.deletedAt ? reviewsTrashDaysLeft(l.deletedAt, nowMs) : 0;
              return (
                <li key={l.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-sm font-semibold">{l.title}</div>
                    <div className="font-mono text-xs text-ink/65">
                      {daysLeft} day{daysLeft === 1 ? "" : "s"} left
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <form action={restoreReviewsTrashFormAction}>
                      <input type="hidden" name="kind" value="lecture" />
                      <input type="hidden" name="id" value={l.id} />
                      <button type="submit" className="btn btn-ghost !px-2.5 !py-1 !text-[9px]">
                        ↺ RESTORE
                      </button>
                    </form>
                    <form action={purgeReviewsTrashFormAction}>
                      <input type="hidden" name="kind" value="lecture" />
                      <input type="hidden" name="id" value={l.id} />
                      <ConfirmSubmit
                        label="✕ DELETE FOREVER"
                        title="DELETE FOREVER?"
                        message={`Permanently delete "${l.title}"? This cannot be undone.`}
                        confirmLabel="DELETE FOREVER"
                        className="btn btn-danger !px-2.5 !py-1 !text-[9px]"
                      />
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
        </Window>
      )}
    </div>
  );
}
