import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getIcpcContestByShortCode } from "@/lib/icpc";
import { renderJoinJudgeShell } from "@/app/icpc/[slug]/join-judge/render-join-judge";

export const metadata: Metadata = { title: "Judge Room Login · PXL Arena" };

export default async function ContestShortCodeJudgePage({
  params,
  searchParams,
}: {
  params: Promise<{ shortCode: string }>;
  searchParams: Promise<{ room?: string; code?: string; error?: string }>;
}) {
  const [{ shortCode }, query] = await Promise.all([params, searchParams]);
  const contest = await getIcpcContestByShortCode(shortCode);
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
