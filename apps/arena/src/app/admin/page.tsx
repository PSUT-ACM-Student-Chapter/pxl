import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ADMIN_GROUPS as GROUPS } from "@/components/sections";
import { SideMenu, WithSideMenu } from "@/components/SideMenu";
import { MEMBER_STATUSES, type MemberStatus } from "@/lib/admin";
import { requireUser } from "@/lib/auth";
import { FEEDBACK_KINDS, type FeedbackKind, type FeedbackStatus, isFeedbackStatus } from "@/lib/feedback";
import { allowedAdminSections, currentPolicy } from "@/lib/policy";
import { Access, Kinds } from "./sections/Access";
import { Announce, Badges, Games, HomeLayout } from "./sections/Club";
import { Data } from "./sections/Data";
import { Discord } from "./sections/Discord";
import { Feedback } from "./sections/Feedback";
import { Log } from "./sections/Log";
import { Members } from "./sections/Members";
import { Notifications } from "./sections/Notifications";
import { Ide } from "./sections/Ide";
import { Overview } from "./sections/Overview";
import { FeaturesSection, InspectorSection, RolesSection } from "./sections/Policy";
import { TestAccounts } from "./sections/TestAccounts";
import { Training } from "./sections/Training";

export const metadata: Metadata = { title: "Admin · PXL Arena" };
// Preparing the IDE runner installs compilers in a sandbox (a minute or two).
export const maxDuration = 300;

// The admin panel, one tool at a time: ?section= picks it. Every section is gated by
// its capability in ADMIN_SECTION_CAPABILITY (src/lib/policy-catalog.ts).

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const me = await requireUser();
  const policy = await currentPolicy();
  const allowedSet = new Set(allowedAdminSections(policy));
  if (allowedSet.size === 0) redirect("/");

  const sp = await searchParams;
  const str = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim() : "");
  const allowed = (id: string) => allowedSet.has(id);
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((s) => allowed(s.id)) })).filter((g) => g.items.length);
  const sections = groups.flatMap((g) => g.items);
  const section = sections.find((s) => s.id === sp.section)?.id ?? sections[0].id;
  const current = sections.find((s) => s.id === section)!;
  const status = (MEMBER_STATUSES as readonly string[]).includes(str(sp.status)) ? (str(sp.status) as MemberStatus) : "all";
  const roleLabel = policy.roles.length ? ` (${policy.roles.map((r) => r.name.toLowerCase()).join(", ")})` : "";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">ADMIN PANEL</h1>
        <p className="font-term text-xl text-acm-dark">&gt; signed in as {me.cfHandle ?? me.email}{roleLabel}. everything you do here is logged.</p>
      </div>

      <WithSideMenu menu={<SideMenu label="Admin tools" groups={groups} current={section} href={(id) => `/admin?section=${id}`} />}>
        <section aria-labelledby="admin-section" className="space-y-6">
          <h2 id="admin-section" className="font-pixel text-[11px] text-title">
            {current.label} <span className="font-term text-lg text-ink/75">· {current.hint}</span>
          </h2>
          {section === "roles" ? (
            <RolesSection />
          ) : section === "features" ? (
            <FeaturesSection />
          ) : section === "inspector" ? (
            <InspectorSection who={str(sp.who)} simRole={str(sp.simRole)} simKind={str(sp.simKind)} simAuth={str(sp.simAuth)} />
          ) : section === "members" ? (
            <Members me={me} canEditRoles={policy.can("admin.members.roles")} q={str(sp.q).slice(0, 80)} kind={str(sp.kind)} status={status} page={Math.max(1, Number(sp.page) || 1)} />
          ) : section === "access" ? (
            <Access kind={str(sp.kind)} />
          ) : section === "kinds" ? (
            <Kinds />
          ) : section === "training" ? (
            <Training />
          ) : section === "badges" ? (
            <Badges />
          ) : section === "announce" ? (
            <Announce />
          ) : section === "home" ? (
            <HomeLayout />
          ) : section === "notifications" ? (
            <Notifications />
          ) : section === "games" ? (
            <Games />
          ) : section === "discord" ? (
            <Discord />
          ) : section === "ide" ? (
            <Ide />
          ) : section === "data" ? (
            <Data admin={policy.isSuper} />
          ) : section === "test-accounts" ? (
            <TestAccounts />
          ) : section === "feedback" ? (
            <Feedback admin={policy.isSuper} status={isFeedbackStatus(str(sp.status)) ? (str(sp.status) as FeedbackStatus) : undefined} kind={str(sp.kind) in FEEDBACK_KINDS ? (str(sp.kind) as FeedbackKind) : undefined} />
          ) : section === "log" ? (
            <Log action={str(sp.action)} />
          ) : (
            <Overview allowed={allowed} />
          )}
        </section>
      </WithSideMenu>
    </div>
  );
}
