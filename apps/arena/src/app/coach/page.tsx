import type { Metadata } from "next";
import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { Tabs } from "@/components/Tabs";
import { Window } from "@/components/Window";
import { requireMember } from "@/lib/auth";
import { coachRow, isActiveCoach, isManager, MAX_CAPACITY } from "@/lib/coaching";
import { ConfirmSubmit } from "../training/forms";
import { stopCoachingAction } from "./actions";
import { VolunteerForm } from "./forms";

export const metadata: Metadata = { title: "Coaching · PXL Arena" };

const TABS = ["trainee", "coach"] as const;
type Tab = (typeof TABS)[number];

/**
 * Coaching for the signed-in member: getting a coach, and coaching others
 * (you can do both). ?tab=trainee|coach; coaches land on their side.
 */
export default async function CoachPage({ searchParams }: PageProps<"/coach">) {
  const me = await requireMember();
  const [row, manager] = await Promise.all([coachRow(me.id), isManager(me)]);
  const volunteered = Boolean(row && !row.leftAt);
  const asked = (await searchParams).tab;
  const tab: Tab = TABS.includes(asked as Tab) ? (asked as Tab) : volunteered ? "coach" : "trainee";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood="happy" size={56} />
          <div>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">COACHING</h1>
            <p className="font-term text-xl text-acm-dark">&gt; get a coach who picks your problems and watches your progress, or be one.</p>
          </div>
        </div>
        {manager && <Link href="/coach/manage" className="btn btn-ghost">COACHING PANEL ▶</Link>}
      </div>

      <Tabs
        label="Coaching"
        tabs={[
          { href: "/coach?tab=trainee", icon: "🎯", label: "GET COACHED", current: tab === "trainee" },
          { href: "/coach?tab=coach", icon: "🧑‍🏫", label: "COACH", current: tab === "coach" },
        ]}
      />

      {tab === "trainee" && (
        <Window title="GET_COACHED.EXE" tour="coach">
          <p className="font-term text-xl text-ink/70">&gt; finding a coach opens soon: coaches are signing up first. check back in a few days.</p>
        </Window>
      )}

      {tab === "coach" && (
        <Window title={volunteered ? "COACH_SETTINGS.EXE" : "VOLUNTEER.EXE"} tour="coach">
          <div className="space-y-4">
            {!volunteered && (
              <p className="text-sm">
                Coach someone: pick problems for them, follow their progress and help them past where they&apos;re stuck. You can coach and have a coach at the same time. The head of training approves new coaches.
              </p>
            )}
            {volunteered && !isActiveCoach(row) && <p className="font-term text-xl">&gt; thanks for volunteering! the head of training will approve you soon.</p>}
            {isActiveCoach(row) && <p className="font-term text-xl">&gt; you&apos;re an approved coach. trainees can find you once matching opens.</p>}
            <VolunteerForm capacity={row?.capacity ?? 2} bio={row?.bio ?? ""} max={Math.max(MAX_CAPACITY, volunteered ? row!.capacity : 0)} saved={volunteered} />
            {volunteered && (
              <form action={stopCoachingAction}>
                <ConfirmSubmit message="Stop coaching? Coming back later needs approving again.">STOP COACHING</ConfirmSubmit>
              </form>
            )}
          </div>
        </Window>
      )}
    </div>
  );
}
