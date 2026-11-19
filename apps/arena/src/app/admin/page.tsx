import type { Metadata } from "next";
import { type MenuGroup, SideMenu, WithSideMenu } from "@/components/SideMenu";
import { MEMBER_STATUSES, type MemberStatus } from "@/lib/admin";
import { FEEDBACK_KINDS, type FeedbackKind, type FeedbackStatus, isFeedbackStatus } from "@/lib/feedback";
import { DEVELOPER_SECTIONS, requireDeveloper } from "@/lib/auth";
import { Access, Kinds } from "./sections/Access";
import { Announce, Badges, Games } from "./sections/Club";
import { Data } from "./sections/Data";
import { Discord } from "./sections/Discord";
import { Feedback } from "./sections/Feedback";
import { Log } from "./sections/Log";
import { Members } from "./sections/Members";
import { Ide } from "./sections/Ide";
import { Overview } from "./sections/Overview";
import { Training } from "./sections/Training";

export const metadata: Metadata = { title: "Admin · PXL Arena" };
// Preparing the IDE runner installs compilers in a sandbox (a minute or two).
export const maxDuration = 300;

// The admin panel, one tool at a time: ?section= picks it (overview by default). Developers see only DEVELOPER_SECTIONS.
const GROUPS: MenuGroup[] = [
  {
    title: "PEOPLE",
    items: [
      { id: "members", label: "MEMBERS", hint: "search, edit, ban, delete", icon: "☺", color: "bg-sky" },
      { id: "access", label: "ALLOWLIST", hint: "let non-PSUT people sign in", icon: "✓", color: "bg-phosphor" },
      { id: "kinds", label: "MEMBER TYPES", hint: "alumni, trainers, your own", icon: "#", color: "bg-amber" },
      { id: "feedback", label: "FEEDBACK", hint: "add-on ideas and bug reports", icon: "?", color: "bg-phosphor" },
    ],
  },
  {
    title: "CLUB",
    items: [
      { id: "training", label: "TRAINING", hint: "tracks, trainers, channels", icon: "✎", color: "bg-phosphor" },
      { id: "badges", label: "CLUB BADGES", hint: "award event badges", icon: "★", color: "bg-grape text-white" },
      { id: "announce", label: "ANNOUNCEMENT", hint: "a banner on every page", icon: "!", color: "bg-signal text-white" },
      { id: "games", label: "GAMES", hint: "daily gud, duels, mini divs", icon: "⚔", color: "bg-beige" },
      { id: "discord", label: "DISCORD", hint: "the PXL bot and channels", icon: "◆", color: "bg-acm text-white" },
    ],
  },
  {
    title: "SYSTEM",
    items: [
      { id: "overview", label: "OVERVIEW", hint: "numbers and to-dos", icon: "◉", color: "bg-navy text-paper" },
      { id: "data", label: "SYNC & DATA", hint: "sync, season, backups, export", icon: "↻", color: "bg-acm text-white" },
      { id: "ide", label: "PXL IDE", hint: "the code runner and usage", icon: "⌨", color: "bg-crt text-phosphor" },
      { id: "log", label: "ACTIVITY LOG", hint: "who did what, when", icon: "≡", color: "bg-panel" },
    ],
  },
];

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const me = await requireDeveloper();
  const sp = await searchParams;
  const str = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim() : "");
  const allowed = (id: string) => me.isAdmin || (DEVELOPER_SECTIONS as readonly string[]).includes(id);
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((s) => allowed(s.id)) })).filter((g) => g.items.length);
  const sections = groups.flatMap((g) => g.items);
  const section = sections.find((s) => s.id === sp.section)?.id ?? "overview";
  const current = sections.find((s) => s.id === section)!;
  const status = (MEMBER_STATUSES as readonly string[]).includes(str(sp.status)) ? (str(sp.status) as MemberStatus) : "all";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">ADMIN PANEL</h1>
        <p className="font-term text-xl text-acm-dark">&gt; signed in as {me.cfHandle ?? me.email}{me.isAdmin ? "" : " (developer)"}. everything you do here is logged.</p>
      </div>

      <WithSideMenu menu={<SideMenu label="Admin tools" groups={groups} current={section} href={(id) => `/admin?section=${id}`} />}>
        <section aria-labelledby="admin-section" className="space-y-6">
          <h2 id="admin-section" className="font-pixel text-[11px] text-title">
            {current.label} <span className="font-term text-lg text-ink/75">· {current.hint}</span>
          </h2>
          {section === "members" ? (
            <Members me={me} q={str(sp.q).slice(0, 80)} kind={str(sp.kind)} status={status} page={Math.max(1, Number(sp.page) || 1)} />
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
          ) : section === "games" ? (
            <Games />
          ) : section === "discord" ? (
            <Discord />
          ) : section === "ide" ? (
            <Ide />
          ) : section === "data" ? (
            <Data admin={me.isAdmin} />
          ) : section === "feedback" ? (
            <Feedback admin={me.isAdmin} status={isFeedbackStatus(str(sp.status)) ? (str(sp.status) as FeedbackStatus) : undefined} kind={str(sp.kind) in FEEDBACK_KINDS ? (str(sp.kind) as FeedbackKind) : undefined} />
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
