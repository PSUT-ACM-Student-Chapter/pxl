import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getIcpcContestByShortCode } from "@/lib/icpc";
import { dateTimeFmt } from "@/components/format";
import { LabLoginForm } from "./LabLoginForm";

export const metadata: Metadata = { title: "Contest Lab Login · PXL Arena" };

export default async function ContestShortCodeLoginPage({
  params,
}: {
  params: Promise<{ shortCode: string }>;
}) {
  const { shortCode } = await params;
  const [contest, user] = await Promise.all([getIcpcContestByShortCode(shortCode), currentUser()]);
  if (!contest) notFound();

  return (
    <div className="mx-auto max-w-lg py-8 sm:py-12">
      <div className="border-2 border-line bg-panel p-6 shadow-hard sm:p-8 space-y-6">
        <div className="space-y-2 border-b-2 border-line/30 pb-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-term text-sm uppercase tracking-wider text-acm-dark">
              ICPC CONTEST ENTRY · {contest.shortCode}
            </span>
            <span className="border border-line/50 bg-surface px-2 py-0.5 font-mono text-xs uppercase text-ink/80">
              {contest.status}
            </span>
          </div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">{contest.title}</h1>
          <p className="font-term text-base text-ink/70">
            Starts {dateTimeFmt.format(contest.startsAt)} ·{" "}
            {contest.idePolicy === "strict_ide" ? "Strict PXL IDE Mode" : "Open IDE Mode"}
          </p>
        </div>

        <LabLoginForm shortCode={contest.shortCode} signedInName={user?.name ?? null} />
      </div>
    </div>
  );
}
