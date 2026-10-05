import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { z } from "zod";
import { db, trainers } from "@/db";
import { Window } from "@/components/Window";
import { TrainerDashboard } from "@/components/portal/TrainerDashboard";
import { updateTrainer } from "../../../actions";
import { AccessPanel } from "./AccessPanel";

export default async function AdminTrainerPage({ params }: PageProps<"/admin/trainers/[id]">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [trainer] = await db.select().from(trainers).where(eq(trainers.id, id));
  if (!trainer) notFound();

  return (
    <TrainerDashboard trainer={trainer} portal="admin">
      <div className="space-y-6">
        <AccessPanel
          trainerId={trainer.id}
          email={trainer.email}
          hasPassword={Boolean(trainer.passwordHash)}
          invitePending={Boolean(trainer.inviteExpiresAt && trainer.inviteExpiresAt > new Date())}
        />
        <Window title="SETTINGS.INI">
          <form action={updateTrainer} className="space-y-3">
            <input type="hidden" name="id" value={trainer.id} />
            <p className="text-sm">
              Drive folder:{" "}
              {trainer.driveFolderId ? (
                <a href={`https://drive.google.com/drive/folders/${trainer.driveFolderId}`} target="_blank" rel="noreferrer" className="text-acm-dark underline">
                  open ↗
                </a>
              ) : (
                "created on the first sync"
              )}
              {trainer.driveSharedEmail && <> · shared with {trainer.driveSharedEmail}</>}
            </p>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="active" defaultChecked={trainer.active} className="h-4 w-4" /> Active trainer
              (unchecking also blocks their login)
            </label>
            <button className="btn btn-ghost">SAVE</button>
          </form>
        </Window>
      </div>
    </TrainerDashboard>
  );
}
