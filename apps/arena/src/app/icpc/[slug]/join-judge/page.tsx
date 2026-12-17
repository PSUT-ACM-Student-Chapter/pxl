import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getIcpcContestBySlug } from "@/lib/icpc";
import { renderJoinJudgeShell } from "./render-join-judge";

export const metadata: Metadata = { title: "Join as ICPC Judge · PXL Arena" };

export default async function JoinIcpcJudgePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ code?: string; room?: string; error?: string }>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  return renderJoinJudgeShell({
    contest: {
      id: contest.id,
      slug: contest.slug,
      shortCode: contest.shortCode,
      title: contest.title,
      status: contest.status,
    },
    code: query.code?.trim() ?? "",
    room: query.room?.trim() ?? "",
    error: query.error?.trim() ?? null,
  });
}
