import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { loadContestStageData } from "@/lib/stage-mode";
import { StageDeckClient } from "./StageDeckClient";

export const metadata: Metadata = { title: "Stage Mode · PXL Arena" };

export default async function ContestStagePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await currentUser();
  const [data, initialNowMs] = await Promise.all([loadContestStageData(id, user), serverNow()]);
  if (!data) notFound();

  return (
    <StageDeckClient
      initialSnapshot={data.snapshot}
      canManage={data.canManage}
      initialNowMs={initialNowMs}
    />
  );
}
