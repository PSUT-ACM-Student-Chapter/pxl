import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import {
  canAccessContestSession,
  canManageIdeContest,
  canViewSelfContestAudit,
  getContestAuditDetail,
} from "@/lib/ide-contest";
import { AuditViewer } from "./AuditViewer";

export const metadata: Metadata = { title: "Contest Mode Audit · PXL Arena" };

export default async function ContestAuditPage({ params }: PageProps<"/contest-mode/[id]">) {
  const user = await requireUser();

  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();

  const isManagerRole = await canManageIdeContest(user);
  let selfView = false;
  let detail = isManagerRole ? await getContestAuditDetail(id) : null;

  if (detail && !(await canAccessContestSession(user, detail.session))) {
    detail = null;
  }

  if (!detail) {
    const canSelf = await canViewSelfContestAudit(user.id, id);
    if (!canSelf) notFound();
    detail = await getContestAuditDetail(id, { selfUserId: user.id });
    if (!detail) notFound();
    selfView = true;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-term text-lg text-ink/70">
            {selfView ? (
              <span>IDE CONTEST MODE / MY AUDIT</span>
            ) : (
              <>
                <Link href="/contest-mode" className="hover:underline">IDE CONTEST MODE</Link> / AUDIT
              </>
            )}
          </p>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">{detail.session.title}</h1>
        </div>
        {!selfView && (
          <Link href="/contest-mode" className="btn btn-ghost">← ALL SESSIONS</Link>
        )}
      </div>

      <AuditViewer
        session={{
          id: detail.session.id,
          title: detail.session.title,
          scope: detail.session.scope,
          strictMode: detail.session.strictMode,
          joinCode: detail.session.joinCode,
          status: detail.session.status,
          startsAt: detail.session.startsAt.toISOString(),
          endsAt: detail.session.endsAt.toISOString(),
          retentionDays: detail.session.retentionDays,
        }}
        archived={detail.archived}
        archiveMeta={detail.archiveMeta}
        participants={detail.participants}
        similarityPairs={detail.similarityPairs}
        missingUsers={detail.missingUsers}
        selfView={selfView}
      />
    </div>
  );
}
