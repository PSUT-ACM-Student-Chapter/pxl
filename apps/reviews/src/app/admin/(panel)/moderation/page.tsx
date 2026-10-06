import Link from "next/link";
import { Window } from "@/components/Window";
import { CommentCard } from "@/components/portal/CommentCard";
import { moderationQueue } from "@/lib/stats";

export default async function ModerationPage() {
  const queue = await moderationQueue();

  return (
    <div className="space-y-6">
      <h1 className="font-pixel text-base text-navy">Needs review</h1>
      <p className="max-w-prose text-sm">
        Comments caught by the offensive-word filter or reported by a trainer. Trainers can&apos;t see them until you
        approve. <strong>Approve</strong> shows the comment to the trainer; <strong>Keep hidden</strong> hides it for
        good. The star ratings count either way.
      </p>

      <Window title={`INBOX.TXT (${queue.length})`} bodyClassName="paper-lines space-y-3 p-5">
        {queue.length === 0 && <p className="font-term text-xl">&gt; nothing to review. all clear.</p>}
        {queue.map((c) => (
          <CommentCard
            key={c.id}
            c={{ ...c, status: "held" }}
            portal="admin"
            showLecture={
              <Link href={`/admin/lectures/${c.lectureId}`} className="text-acm-dark normal-case underline">
                · {c.trainer} — {c.lecture} ({c.heldOn.toISOString().slice(0, 10)})
              </Link>
            }
          />
        ))}
      </Window>
    </div>
  );
}
