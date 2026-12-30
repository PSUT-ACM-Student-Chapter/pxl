import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Pxl } from "@pxl/ui/pxl";
import { Window } from "@pxl/ui/window";
import { Badge, ButtonLink, Card, Inset } from "@/components/ui";
import { currentUser, isTestUser } from "@/lib/auth";
import { findHiitEditorInviteByCode, hiitRoleForEdition } from "@/lib/hiit";
import { checkFeature } from "@/lib/policy";
import { FeatureUnavailable } from "@/components/FeatureGate";
import { AcceptHiitInviteForm } from "./AcceptHiitInviteForm";

export const metadata: Metadata = {
  title: "HIIT Editor Invite · PXL Arena",
};

export default async function HiitEditorInvitePage({ params }: PageProps<"/hiit/invite/[code]">) {
  const gate = await checkFeature("hiit");
  if (!gate.visible) return <FeatureUnavailable title="HIIT" decision={gate} />;

  const { code } = await params;
  const [invite, user] = await Promise.all([findHiitEditorInviteByCode(code), currentUser()]);
  if (!invite) notFound();

  const isTest = Boolean(user && isTestUser(user));
  const existingRole = user && !isTest ? await hiitRoleForEdition(user, invite.editionId) : null;
  const roleLabel = invite.role === "co_lead" ? "Co-Lead" : "Question Author";

  return (
    <div className="mx-auto max-w-xl space-y-5 py-4">
      <Window title="HIIT_EDITOR_INVITE.EXE">
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <Pxl mood={invite.status === "active" ? "happy" : "idle"} size={48} />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="accent">{roleLabel}</Badge>
                <Badge tone={invite.status === "active" ? "success" : "danger"}>{invite.status.toUpperCase()}</Badge>
              </div>
              <h1 className="font-pixel text-sm leading-relaxed text-title sm:text-base">{invite.editionName}</h1>
              <p className="text-sm text-ink/80">{invite.label}</p>
            </div>
          </div>

          <Inset tone="info" className="space-y-1.5 text-sm">
            {invite.role === "co_lead" ? (
              <p>
                As a <strong>Co-Lead</strong>, you can edit campaign settings, schedule &amp; remove questions, manage hints/editorials, change live status, and invite other editors.
              </p>
            ) : (
              <p>
                As a <strong>Question Author</strong>, you can claim open day slots, search &amp; add questions, reorder days, and write progressive hints &amp; editorials.
              </p>
            )}
          </Inset>

          {invite.status !== "active" ? (
            <Card tone="warning" padding="sm">
              <p className="text-sm text-ink/85">
                {invite.status === "expired"
                  ? "This invite link has expired. Ask a HIIT Co-Lead for a fresh link."
                  : invite.status === "full"
                    ? "This invite link has already reached its maximum uses."
                    : "This invite link was revoked by a HIIT Co-Lead."}
              </p>
            </Card>
          ) : !user ? (
            <div className="space-y-2.5">
              <p className="text-sm text-ink/80">Sign in with your Arena account to accept this editor invite.</p>
              <ButtonLink href={`/login?next=${encodeURIComponent(`/hiit/invite/${invite.code}`)}`} variant="primary">
                SIGN IN TO ACCEPT ▶
              </ButtonLink>
            </div>
          ) : isTest ? (
            <Card tone="warning" padding="sm">
              <p className="text-sm text-ink/85">
                Ephemeral test accounts cannot accept HIIT editor invites. Return to your real Arena account to join this edition.
              </p>
            </Card>
          ) : existingRole === "co_lead" || existingRole === invite.role ? (
            <div className="space-y-3">
              <p className="text-sm text-ink/85">
                You already have <strong>{existingRole === "co_lead" ? "Co-Lead" : "Question Author"}</strong> access to this edition.
              </p>
              <ButtonLink href={`/hiit/manage?edition=${encodeURIComponent(invite.editionSlug)}`} variant="primary">
                OPEN HIIT WORKSPACE ▶
              </ButtonLink>
            </div>
          ) : (
            <AcceptHiitInviteForm code={invite.code} editionSlug={invite.editionSlug} roleLabel={roleLabel} />
          )}
        </div>
      </Window>
    </div>
  );
}
