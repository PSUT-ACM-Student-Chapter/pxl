import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { currentUser } from "@/lib/auth";
import { minidivView, pollMinidiv } from "@/lib/minidiv";
import { cancel, forceStart, join, leave } from "../actions";
import { MinidivRoom } from "./MinidivRoom";

export default async function MinidivRoomPage({ params, searchParams }: PageProps<"/minidiv/[id]">) {
  const { id } = await params;
  const { e } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await currentUser();
  await pollMinidiv(id).catch(() => {});
  const view = await minidivView(id, user?.id);
  if (!view) notFound();
  return (
    <div className="space-y-4">
      {typeof e === "string" && <Flash>{e}</Flash>}
      <MinidivRoom initial={view} canJoin={Boolean(user?.cfHandle)} canStart={view.isHost || Boolean(user?.isAdmin)} actions={{ join, leave, cancel, forceStart }} />
    </div>
  );
}
