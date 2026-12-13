import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db, lectures, trainers } from "@/db";
import { AlreadyReviewed } from "@/components/AlreadyReviewed";
import { Pxl } from "@/components/Pxl";
import { hasReviewed } from "@/lib/anon";
import { acceptingReviews, LEVEL_LABELS } from "@/lib/criteria";
import { hasPass } from "@/lib/live-code";
import { checkPublicFeature } from "@/lib/policy";
import { JoinForm } from "@/app/JoinForm";
import { Window } from "@/components/Window";
import { ReviewForm } from "./ReviewForm";

export default async function ReviewPage({ params }: PageProps<"/r/[code]">) {
  const gate = await checkPublicFeature("reviews.submissions");
  if (!gate.visible) {
    return (
      <div className="flex flex-col items-center gap-6 text-center">
        <Pxl mood="think" size={140} />
        <Window title="PAUSED.TXT" className="max-w-md">
          <p>{gate.message || "Lecture reviews are temporarily paused by the committee. Check back soon!"}</p>
        </Window>
      </div>
    );
  }
  const { code } = await params;
  const [row] = await db
    .select({ lecture: lectures, trainer: trainers.name })
    .from(lectures)
    .innerJoin(trainers, eq(trainers.id, lectures.trainerId))
    .where(eq(lectures.code, code.toUpperCase()));

  if (!row || row.lecture.deletedAt) notFound();
  const { lecture, trainer } = row;

  if (!acceptingReviews(lecture)) {
    return (
      <div className="flex flex-col items-center gap-6 text-center">
        <Pxl mood="think" size={140} />
        <Window title="CLOSED.TXT" className="max-w-md">
          <p>Reviews for <strong>{lecture.title}</strong> are closed. Catch the next one!</p>
        </Window>
      </div>
    );
  }

  // A shared link alone isn't enough: you need the live code from the room.
  // Check the cookie pass before hitting the DB for hasReviewed.
  if (!(await hasPass(lecture.id))) {
    return (
      <div className="flex flex-col items-center gap-6">
        <Pxl mood="think" size={120} />
        <Window title="VERIFY.EXE" className="w-full max-w-md">
          <p className="mb-4">
            To review <strong>{lecture.title}</strong>, enter the code currently shown on the projector.
          </p>
          <JoinForm />
        </Window>
      </div>
    );
  }

  if (await hasReviewed(lecture.id)) return <AlreadyReviewed title={lecture.title} />;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="idle" size={72} />
        <div>
          <p className="font-term text-xl text-acm-dark">&gt; now reviewing</p>
          <h1 className="font-pixel text-sm leading-relaxed text-navy sm:text-base">{lecture.title}</h1>
          <p className="text-sm">
            with <strong>{trainer}</strong> · <span className="uppercase">{LEVEL_LABELS[lecture.level]}</span> ·{" "}
            {lecture.heldOn.toLocaleDateString("en-GB", { dateStyle: "medium" })}
          </p>
        </div>
      </div>
      <ReviewForm code={lecture.code} />
    </div>
  );
}
