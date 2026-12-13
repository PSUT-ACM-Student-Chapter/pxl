import { and, count, eq, isNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import { z } from "zod";
import { db, lectures, trainers } from "@/db";
import Link from "next/link";
import { ActivityTable } from "@/components/ActivityTable";
import { TrainerDashboard } from "@/components/portal/TrainerDashboard";
import { Window } from "@/components/Window";
import { activity } from "@/lib/activity";
import { semesterFor, trainerSemesters } from "@/lib/semesters";
import { AccessPanel } from "./AccessPanel";
import { SettingsPanel } from "./SettingsPanel";

export default async function AdminTrainerPage({
  params,
  searchParams,
}: PageProps<"/admin/trainers/[id]">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [trainer] = await db.select().from(trainers).where(and(eq(trainers.id, id), isNull(trainers.deletedAt)));
  if (!trainer) notFound();
  const [[{ lectureCount }], recent, semester, semesters] = await Promise.all([
    db.select({ lectureCount: count() }).from(lectures).where(and(eq(lectures.trainerId, id), isNull(lectures.deletedAt))),
    activity({ trainerId: id, pageSize: 10 }),
    semesterFor((await searchParams).semester),
    trainerSemesters(id),
  ]);

  return (
    <div className="space-y-6">
      <TrainerDashboard trainer={trainer} portal="admin" semester={semester} semesters={semesters}>
        <div className="space-y-6">
          <AccessPanel
            trainerId={trainer.id}
            email={trainer.email}
            hasPassword={Boolean(trainer.passwordHash)}
            invitePending={Boolean(
              trainer.inviteExpiresAt && trainer.inviteExpiresAt > new Date(),
            )}
          />
          <SettingsPanel trainer={trainer} lectureCount={lectureCount} />
        </div>
      </TrainerDashboard>
      <Window
        title={`RECENT_ACTIVITY.LOG (${recent.total})`}
        bodyClassName="overflow-x-auto"
      >
        <ActivityTable
          rows={recent.rows}
          empty="nothing logged for this trainer yet."
        />
        {recent.total > recent.rows.length && (
          <p className="p-3 text-right">
            <Link
              href={`/admin/log?trainer=${trainer.id}`}
              className="font-term text-lg text-acm-dark underline"
            >
              see all {recent.total} entries ▶
            </Link>
          </p>
        )}
      </Window>
    </div>
  );
}
