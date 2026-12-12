import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, getPrintablePacketData, hasIcpcPermission } from "@/lib/icpc";
import { dateTimeFmt } from "@/components/format";
import { PrintPacketView } from "./PrintPacketView";

export const metadata: Metadata = { title: "Print Contest Packets · PXL Arena" };

export default async function IcpcPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ team?: string; lab?: string; autoprint?: string }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) notFound();

  const data = await getPrintablePacketData(contest.id, {
    teamId: query.team,
    lab: query.lab,
  });

  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://arena.psutacm.com").replace(/\/+$/, "");
  const loginUrl = `${baseUrl}/c/${contest.shortCode}`;

  return (
    <PrintPacketView
      contest={{
        slug: contest.slug,
        title: contest.title,
        shortCode: contest.shortCode,
        startsAtLabel: dateTimeFmt.format(contest.startsAt),
        idePolicy: contest.idePolicy,
      }}
      teams={data.teams}
      problems={data.problems}
      loginUrl={loginUrl}
      autoPrint={query.autoprint === "1"}
      labs={data.allLabs}
      totalTeamCount={data.totalTeamCount}
      selectedLab={query.lab ?? null}
      selectedTeamId={query.team ?? null}
    />
  );
}
