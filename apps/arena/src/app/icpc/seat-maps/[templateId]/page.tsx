import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { hasIcpcPermission } from "@/lib/icpc";
import { getSeatMapTemplate } from "@/lib/icpc-seat-map-store";
import { SeatMapClient } from "../../[slug]/seat-map/SeatMapClient";

export const metadata: Metadata = { title: "Configure Seat Map · PXL Arena" };

export default async function IcpcSeatMapTemplatePage({
  params,
}: {
  params: Promise<{ templateId: string }>;
}) {
  const { templateId } = await params;
  const user = await requireUser();
  if (!(await hasIcpcPermission(user, "icpc.manage"))) notFound();

  const [tpl, nowMs] = await Promise.all([getSeatMapTemplate(templateId), serverNow()]);
  if (!tpl) notFound();

  return (
    <SeatMapClient
      contest={{ slug: "", title: tpl.meta.name }}
      templateMode={{
        id: tpl.meta.id,
        name: tpl.meta.name,
        description: tpl.meta.description,
      }}
      currentUserId={user.id}
      canManage={true}
      canRunBalloons={false}
      canManageBalloons={false}
      initialServerNowMs={nowMs}
      initialBlueprints={tpl.blueprints}
      initialTeams={[]}
    />
  );
}
