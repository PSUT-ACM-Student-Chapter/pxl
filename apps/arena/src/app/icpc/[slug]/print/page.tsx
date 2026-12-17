import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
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

  const [data, origin] = await Promise.all([
    getPrintablePacketData(contest.id, {
      teamId: query.team,
      lab: query.lab,
    }),
    baseUrl(),
  ]);

  const cleanOrigin = origin.replace(/\/+$/, "");
  const loginUrl = `${cleanOrigin}/c/${encodeURIComponent(contest.shortCode)}`;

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
      baseUrl={cleanOrigin}
      loginUrl={loginUrl}
      autoPrint={query.autoprint === "1"}
      labs={data.allLabs}
      totalTeamCount={data.totalTeamCount}
      selectedLab={query.lab ?? null}
      selectedTeamId={query.team ?? null}
    />
  );
}
