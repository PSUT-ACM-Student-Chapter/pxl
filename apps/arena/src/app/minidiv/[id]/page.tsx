import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { currentUser } from "@/lib/auth";
import { canManageIdeContest } from "@/lib/ide-contest";
import { minidivView, pollMinidiv } from "@/lib/minidiv";
import { cancel, forceStart, join, leave } from "../actions";
import { MinidivRoom } from "./MinidivRoom";

export default async function MinidivRoomPage({ params, searchParams }: PageProps<"/minidiv/[id]">) {
  const { id } = await params;
  const { e } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await currentUser();
  await pollMinidiv(id).catch(() => {});
  const [view, canProctor] = await Promise.all([minidivView(id, user?.id), canManageIdeContest(user)]);
  if (!view) notFound();
  return (
    <div className="space-y-4">
      {typeof e === "string" && <Flash>{e}</Flash>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {user && (
          <a href="/api/ide/launch" target="_blank" rel="noreferrer" className="chip">
            Open PXL IDE (Verified) ↗
          </a>
        )}
        {canProctor && (
          <Link
            href={`/contest-mode?scope=minidiv&minidiv=${encodeURIComponent(id)}&title=${encodeURIComponent(`Mini Div: ${view.title}`)}`}
            className="chip"
          >
            ● IDE Contest Mode
          </Link>
        )}
      </div>
      <MinidivRoom initial={view} canJoin={Boolean(user?.cfHandle)} canStart={view.isHost || Boolean(user?.isAdmin)} actions={{ join, leave, cancel, forceStart }} />
    </div>
  );
}
