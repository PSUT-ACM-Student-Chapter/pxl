import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { requireUser } from "@/lib/auth";
import { duelView, pollDuel } from "@/lib/duels";
import { acceptDuel, cancelDuel, declineDuel, resignDuel } from "../actions";
import { LiveDuel } from "./LiveDuel";

export default async function DuelPage({ params, searchParams }: PageProps<"/duels/[id]">) {
  const me = await requireUser();
  const { id } = await params;
  const { e, unrated } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  await pollDuel(id).catch(() => {});
  const view = await duelView(id);
  if (!view) notFound();
  const side = view.sides.a.id === me.id ? "a" : view.sides.b.id === me.id ? "b" : null;

  return (
    <div className="space-y-4">
      {typeof e === "string" && <Flash>{e}</Flash>}
      {unrated && <Flash kind="info">You&apos;ve had 3 rated duels with them this week, so this one is unrated.</Flash>}
      <LiveDuel
        initial={view}
        me={side}
        actions={{ accept: acceptDuel, decline: declineDuel, cancel: cancelDuel, resign: resignDuel }}
      />
    </div>
  );
}
