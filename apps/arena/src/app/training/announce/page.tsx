import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Window } from "@/components/Window";
import { AnnouncementForm } from "@/app/admin/forms";
import { getAnnouncement } from "@/lib/admin";
import { requireUser } from "@/lib/auth";
import { dayKey } from "@/lib/scoring";
import { canAnnounce } from "@/lib/semesters";

export const metadata: Metadata = { title: "Site announcement · PXL Arena" };

/**
 * The site-wide announcement for the head(s) of training: the same banner on
 * every page (and optional #arena-announcements post) admins set from /admin.
 */
export default async function TrainingAnnouncePage() {
  const me = await requireUser();
  if (!(await canAnnounce(me))) notFound();
  const a = await getAnnouncement();
  return (
    <div className="space-y-6">
      <div>
        <p className="font-term text-lg text-ink/70">
          <Link href="/training" className="hover:underline">TRAINING</Link> /
        </p>
        <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">SITE ANNOUNCEMENT</h1>
        <p className="font-term text-xl text-acm-dark">&gt; a banner at the top of every page, for everyone. Use it for lecture changes, contests and big news.</p>
      </div>
      <Window title="ANNOUNCEMENT.TXT" tour="trainer-announce">
        {a ? (
          <div className="mb-4">
            <p className="label mb-1">Live now</p>
            <p className="border-[3px] border-line px-3 py-2 font-term text-xl">📣 {a.text}</p>
          </div>
        ) : (
          <p className="mb-4 font-term text-xl text-ink/70">&gt; no announcement right now.</p>
        )}
        <AnnouncementForm current={a && { text: a.text, tone: a.tone, link: a.link ?? "", until: a.until ? dayKey(new Date(a.until)) : "" }} />
      </Window>
    </div>
  );
}
