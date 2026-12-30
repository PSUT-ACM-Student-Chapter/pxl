import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ADMIN_GROUPS as GROUPS, ADMIN_LEGACY_SECTION, ADMIN_TABS } from "@/components/sections";
import { SideMenu, WithSideMenu } from "@/components/SideMenu";
import { Tabs } from "@/components/Tabs";
import { MEMBER_STATUSES, type MemberStatus } from "@/lib/admin";
import { parseAnalyticsRange } from "@/lib/analytics-math";
import { requireUser } from "@/lib/auth";
import { FEEDBACK_KINDS, type FeedbackKind, type FeedbackStatus, isFeedbackStatus, newFeedbackCount } from "@/lib/feedback";
import { allowedAdminSections, allowedAdminTabs, currentPolicy } from "@/lib/policy";
import { Access, Kinds } from "./sections/Access";
import { ArenaRatings } from "./sections/ArenaRatings";
import { Announce, Badges, Contests, Games, HomeLayout } from "./sections/Club";
import { Data } from "./sections/Data";
import { Discord } from "./sections/Discord";
import { Feedback } from "./sections/Feedback";
import { Growth } from "./sections/Growth";
import { Handover } from "./sections/Handover";
import { Ide } from "./sections/Ide";
import { Links } from "./sections/Links";
import { Log } from "./sections/Log";
import { Members } from "./sections/Members";
import { Notifications } from "./sections/Notifications";
import { Overview } from "./sections/Overview";
import { ExperimentsSection } from "./sections/Experiments";
import { FeaturesSection, InspectorSection, RolesSection } from "./sections/Policy";
import { SystemSetup } from "./sections/SystemSetup";
import { TestAccounts } from "./sections/TestAccounts";
import { TlePoints } from "./sections/TlePoints";
import { Training } from "./sections/Training";
import { Wrapped } from "./sections/Wrapped";

export const metadata: Metadata = { title: "Admin · PXL Arena" };
// Preparing the IDE runner installs compilers in a sandbox (a minute or two).
export const maxDuration = 300;

// The admin panel, consolidated into task-oriented sections with sub-tabs (?section=&tab=).
// Legacy ?section=<old> URLs resolve via ADMIN_LEGACY_SECTION. Every tab is gated by
// ADMIN_TAB_CAPABILITY / TABLESS_ADMIN_SECTION_CAPABILITY (src/lib/policy-catalog.ts).

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const me = await requireUser();
  const [policy, sp] = await Promise.all([currentPolicy(), searchParams]);
  const str = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim() : "");
  if (str(sp.section) === "judge") {
    const err = str(sp.err);
    redirect(err ? `/icpc?tab=domjudge&err=${encodeURIComponent(err)}` : "/icpc?tab=domjudge");
  }
  const allowedSet = new Set(allowedAdminSections(policy));
  if (allowedSet.size === 0) redirect("/");
  const openFeedback = allowedSet.has("feedback") ? await newFeedbackCount() : 0;
  const allowed = (id: string, tabId?: string | null) => {
    if (!allowedSet.has(id)) return false;
    if (!tabId) return true;
    const tabs = allowedAdminTabs(policy, id);
    return tabs ? tabs.includes(tabId) : true;
  };
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((s) => allowed(s.id)) })).filter((g) => g.items.length);
  const sections = groups.flatMap((g) => g.items);
  if (sections.length === 0) redirect("/");

  const rawSection = str(sp.section);
  const legacy = Object.hasOwn(ADMIN_LEGACY_SECTION, rawSection) ? ADMIN_LEGACY_SECTION[rawSection] : undefined;
  const requestedSection = legacy?.section ?? rawSection;
  const section = sections.find((s) => s.id === requestedSection)?.id ?? sections[0].id;
  const current = sections.find((s) => s.id === section)!;

  const allowedTabIds = allowedAdminTabs(policy, section);
  const sectionTabs = ADMIN_TABS[section]?.filter((t) => !allowedTabIds || allowedTabIds.includes(t.id));
  const requestedTab = str(sp.tab) || legacy?.tab || "";
  const tab = sectionTabs && sectionTabs.length > 0 ? (sectionTabs.find((t) => t.id === requestedTab)?.id ?? sectionTabs[0].id) : "";
  const activeTab = sectionTabs?.find((t) => t.id === tab);

  const status = (MEMBER_STATUSES as readonly string[]).includes(str(sp.status)) ? (str(sp.status) as MemberStatus) : "all";
  const rawPage = Number(sp.page);
  const page = Number.isFinite(rawPage) ? Math.max(1, Math.floor(rawPage)) : 1;
  const feedbackKind = Object.hasOwn(FEEDBACK_KINDS, str(sp.kind)) ? (str(sp.kind) as FeedbackKind) : undefined;
  const range = parseAnalyticsRange(str(sp.range));
  const roleLabel = policy.roles.length ? ` (${policy.roles.map((r) => r.name.toLowerCase()).join(", ")})` : "";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">ADMIN PANEL</h1>
        <p className="font-term text-xl text-acm-dark">&gt; signed in as {me.cfHandle ?? me.email}{roleLabel}. everything you do here is logged.</p>
      </div>

      <WithSideMenu
        menu={
          <div data-tour="admin-menu">
            <SideMenu
              label="Admin tools"
              groups={groups}
              current={section}
              href={(id) => `/admin?section=${id}`}
              badges={openFeedback > 0 ? { feedback: String(openFeedback) } : {}}
            />
          </div>
        }
      >
        <section aria-labelledby="admin-section" data-tour="admin-section" className="space-y-6">
          <div className="space-y-3">
            <h2 id="admin-section" className="font-pixel text-[11px] text-title">
              {current.label} <span className="font-term text-lg text-ink/75">· {activeTab?.hint ?? current.hint}</span>
            </h2>
            {sectionTabs && sectionTabs.length > 1 && (
              <Tabs
                label={`${current.label} tabs`}
                wrap
                tabs={sectionTabs.map((t) => ({
                  href: `/admin?section=${section}&tab=${t.id}`,
                  icon: t.icon,
                  label: t.label,
                  current: t.id === tab,
                }))}
              />
            )}
          </div>

          {section === "policy" ? (
            tab === "experiments" ? (
              <ExperimentsSection appParam={str(sp.app)} editParam={str(sp.edit)} />
            ) : tab === "roles" ? (
              <RolesSection />
            ) : tab === "inspector" ? (
              <InspectorSection
                who={str(sp.who)}
                simRole={str(sp.simRole)}
                simKind={str(sp.simKind)}
                simAuth={str(sp.simAuth)}
                appFilter={str(sp.app)}
              />
            ) : (
              <FeaturesSection appParam={str(sp.app)} editParam={str(sp.edit)} />
            )
          ) : section === "people" ? (
            tab === "access" ? (
              <Access kind={str(sp.kind)} page={page} />
            ) : tab === "kinds" ? (
              <Kinds />
            ) : tab === "tle" ? (
              <TlePoints />
            ) : (
              <Members
                me={me}
                canEditRoles={policy.can("admin.members.roles")}
                canExport={policy.can("admin.export")}
                isSuper={policy.isSuper}
                q={str(sp.q).slice(0, 80)}
                kind={str(sp.kind)}
                status={status}
                page={page}
              />
            )
          ) : section === "training" ? (
            <Training canOpenHandover={policy.can("admin.data")} />
          ) : section === "wrapped" ? (
            <Wrapped year={Number(str(sp.year)) || undefined} />
          ) : section === "feedback" ? (
            <Feedback
              admin={policy.isSuper}
              status={isFeedbackStatus(str(sp.status)) ? (str(sp.status) as FeedbackStatus) : undefined}
              kind={feedbackKind}
            />
          ) : section === "club" ? (
            tab === "home" ? (
              <HomeLayout />
            ) : tab === "badges" ? (
              <Badges />
            ) : tab === "contests" ? (
              <Contests />
            ) : tab === "games" ? (
              <Games />
            ) : tab === "ratings" ? (
              <ArenaRatings />
            ) : (
              <Announce />
            )
          ) : section === "comms" ? (
            tab === "discord" ? (
              <Discord />
            ) : (
              <Notifications />
            )
          ) : section === "system" ? (
            tab === "handover" ? (
              <Handover
                actorId={me.id}
                isSuper={policy.isSuper}
                canManageRoles={policy.can("admin.members.roles")}
                canManageTraining={policy.can("training.manage_all")}
              />
            ) : tab === "data" ? (
              <Data admin={policy.isSuper} />
            ) : tab === "ide" ? (
              <Ide />
            ) : tab === "test-accounts" ? (
              <TestAccounts />
            ) : tab === "log" ? (
              <Log action={str(sp.action)} page={page} />
            ) : (
              <SystemSetup isSuper={policy.isSuper} />
            )
          ) : tab === "growth" ? (
            <Growth range={range} />
          ) : tab === "links" ? (
            <Links isSuper={policy.isSuper} />
          ) : (
            <Overview me={me} policy={policy} allowed={allowed} openFeedback={openFeedback} isSuper={policy.isSuper} />
          )}
        </section>
      </WithSideMenu>
    </div>
  );
}
