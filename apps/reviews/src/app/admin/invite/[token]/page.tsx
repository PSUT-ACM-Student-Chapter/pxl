import { and, eq, gt } from "drizzle-orm";
import { admins, db } from "@/db";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { hmac } from "@/lib/crypto";
import { AdminInviteForm } from "./AdminInviteForm";

export default async function AdminInvitePage({ params }: PageProps<"/admin/invite/[token]">) {
  const { token } = await params;
  const [admin] = await db
    .select({ name: admins.name, email: admins.email })
    .from(admins)
    .where(and(eq(admins.inviteTokenHash, hmac(`admin-invite:${token}`)), gt(admins.inviteExpiresAt, new Date()), eq(admins.active, true)));
  return (
    <div className="flex flex-col items-center gap-6">
      <Pxl mood={admin ? "happy" : "think"} size={110} />
      <Window title="ADMIN_SETUP.EXE" className="w-full max-w-sm">
        {admin ? (
          <>
            <p className="mb-4">
              Welcome to the committee, <strong>{admin.name}</strong>! Choose a password for <strong>{admin.email}</strong>.
            </p>
            <AdminInviteForm token={token} />
          </>
        ) : (
          <p>This invite link is invalid or has expired. Ask another admin for a new one.</p>
        )}
      </Window>
    </div>
  );
}
