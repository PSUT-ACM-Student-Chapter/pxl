import Link from "next/link";
import { Pxl } from "@pxl/ui/pxl";
import { Window } from "@pxl/ui/window";

export function AlreadyReviewedMessage() {
  return (
    <>
      <p className="font-pixel text-xs leading-relaxed text-navy">ONE REVIEW PER LECTURE</p>
      <p className="mt-3">
        You&apos;ve already reviewed this lecture from this device. Each student can only submit one review per
        lecture so the stats stay fair.
      </p>
      <p className="mt-2 font-term text-lg text-ink/70">&gt; your first review was saved anonymously. thanks!</p>
    </>
  );
}

export function AlreadyReviewed({ title }: { title: string }) {
  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <Pxl mood="wow" size={140} />
      <Window title="ALREADY_SENT.LOG" className="max-w-md">
        <p className="mb-3 text-sm text-ink/70">{title}</p>
        <AlreadyReviewedMessage />
        <Link href="/" className="btn btn-ghost mt-5">◀ HOME</Link>
      </Window>
    </div>
  );
}
