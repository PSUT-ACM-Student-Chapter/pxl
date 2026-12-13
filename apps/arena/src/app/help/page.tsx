import type { Metadata } from "next";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { FEEDBACK_KINDS, FEEDBACK_LIMITS, FEEDBACK_STATUSES, markHelpSeen, myFeedback } from "@/lib/feedback";
import { CatPreferenceToggle } from "@/components/CatCompanions";
import { TourButton, TourHub } from "@/components/PxlTour";
import { TipsPreferenceToggle } from "@/components/TipsAndTricks";
import { HelpForm } from "./HelpForm";
import { Empty } from "@/components/Empty";
import { fullDateFmt } from "@/components/format";

export const metadata: Metadata = { title: "Help · PXL Arena" };

const STATUS_COLOR = { new: "bg-sky", planned: "bg-amber", done: "bg-phosphor", declined: "bg-beige" } as const;

/** Help: suggest an add-on or report a bug, follow replies, and launch any PXL tour. */
export default async function Help({ searchParams }: PageProps<"/help">) {
  const me = await requireUser();
  const sp = await searchParams;
  const from = typeof sp.from === "string" && sp.from.startsWith("/") && !sp.from.startsWith("/help") ? sp.from.slice(0, 200) : "";
  const mine = await myFeedback(me.id);
  // Seeing this page clears the "new reply" dot in the top bar (skip the write if already seen).
  if (mine.some((f) => f.reply && (!me.helpSeenAt || f.updatedAt > me.helpSeenAt))) await markHelpSeen(me.id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <Pxl mood="happy" size={56} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">HELP</h1>
          <p className="font-term text-xl text-acm-dark">&gt; guided tours, quick tips, ideas and bug reports.</p>
        </div>
        <span className="ml-auto">
          <TourButton>🗺 ALL TOURS</TourButton>
        </span>
      </div>

      <Window title="TOURS_WITH_PXL.EXE" tour="help-tours">
        <div className="space-y-4">
          <TipsPreferenceToggle />
          <CatPreferenceToggle />
          <TourHub />
        </div>
      </Window>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] [&>*]:min-w-0">
        <Window title="SEND.EXE" tour="help-send">
          <HelpForm initialKind={sp.kind === "bug" ? "bug" : "idea"} page={from} limits={FEEDBACK_LIMITS} />
        </Window>

        <Window title={`YOUR_REPORTS (${mine.length})`}>
          {mine.length === 0 ? (
            <Empty mood="happy">nothing sent yet. the committee sees who sent each report, so they can follow up.</Empty>
          ) : (
            <ul className="space-y-3">
              {mine.map((f) => (
                <li key={f.id} className="border-2 border-line bg-surface p-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className={`border-2 border-line px-1.5 font-pixel text-[7px] leading-relaxed ${STATUS_COLOR[f.status]}`}>{FEEDBACK_STATUSES[f.status]}</span>
                    <span className="font-term text-base text-ink/70">
                      {FEEDBACK_KINDS[f.kind]} · {fullDateFmt.format(f.createdAt)}
                    </span>
                  </p>
                  <p className="mt-1 font-semibold">{f.title}</p>
                  {f.reply && (
                    <p className="mt-2 border-l-4 border-acm bg-sky/30 px-2 py-1">
                      <span className="font-pixel text-[7px]">COMMITTEE:</span> {f.reply}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Window>
      </div>
    </div>
  );
}
