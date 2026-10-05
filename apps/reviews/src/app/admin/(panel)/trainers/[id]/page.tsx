import { count, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { z } from "zod";
import { db, lectures, trainers } from "@/db";
import { TrainerDashboard } from "@/components/portal/TrainerDashboard";
import { AccessPanel } from "./AccessPanel";
import { SettingsPanel } from "./SettingsPanel";

export default async function AdminTrainerPage({ params }: PageProps<"/admin/trainers/[id]">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [trainer] = await db.select().from(trainers).where(eq(trainers.id, id));
  if (!trainer) notFound();
  const [{ lectureCount }] = await db.select({ lectureCount: count() }).from(lectures).where(eq(lectures.trainerId, id));

  return (
    <TrainerDashboard trainer={trainer} portal="admin">
      <div className="space-y-6">
        <AccessPanel
          trainerId={trainer.id}
          email={trainer.email}
          hasPassword={Boolean(trainer.passwordHash)}
          invitePending={Boolean(trainer.inviteExpiresAt && trainer.inviteExpiresAt > new Date())}
        />
        <SettingsPanel
          trainer={trainer}
          lectureCount={lectureCount}
          driveLink={trainer.driveFolderId ? `https://drive.google.com/drive/folders/${trainer.driveFolderId}` : null}
        />
      </div>
    </TrainerDashboard>
  );
}
