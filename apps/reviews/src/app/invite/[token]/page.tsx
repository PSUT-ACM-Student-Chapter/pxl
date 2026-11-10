import { and, eq, gt } from "drizzle-orm";
import { db, trainers } from "@/db";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { hmac } from "@/lib/crypto";
import { InviteForm } from "./InviteForm";

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const [trainer] = await db
    .select({ name: trainers.name, email: trainers.email })
    .from(trainers)
    .where(and(eq(trainers.inviteTokenHash, hmac(`invite:${token}`)), gt(trainers.inviteExpiresAt, new Date()), eq(trainers.active, true)));

  return (
    <div className="flex flex-col items-center gap-6">
      <Pxl mood={trainer ? "happy" : "think"} size={110} />
      <Window title="SETUP.EXE" className="w-full max-w-sm">
        {trainer ? (
          <>
            <p className="mb-4">
              Welcome, <strong>{trainer.name}</strong>! Choose a password for <strong>{trainer.email}</strong>.
            </p>
            <InviteForm token={token} />
          </>
        ) : (
          <p>This invite link is invalid or has expired. Ask the committee for a new one.</p>
        )}
      </Window>
    </div>
  );
}
