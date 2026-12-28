import type { Metadata } from "next";
import Link from "next/link";
import { Empty } from "@/components/Empty";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { weekdayTimeFmt } from "@/components/format";
import { Pxl } from "@/components/Pxl";
import { MINIDIV_TABS as TABS } from "@/components/sections";
import { Tabs } from "@/components/Tabs";
import { Badge, ButtonLink, PageHeader, type BadgeTone } from "@/components/ui";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { canUsePolygonFromPolicy } from "@/lib/contest-policy-rules";
import { canManageIdeContest } from "@/lib/ide-contest";
import { COUNTS, DURATIONS, listMinidivs } from "@/lib/minidiv";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { contestMetaBadges } from "@/lib/contests-unified-rules";
import { CreateForm } from "./CreateForm";

export const metadata: Metadata = { title: "Mini Div · PXL Arena" };

const STATUS_TONE: Record<string, BadgeTone> = {
  lobby: "warning",
  running: "danger",
  finished: "success",
  cancelled: "neutral",
};

type Tab = keyof typeof TABS;

type Round = Awaited<ReturnType<typeof listMinidivs>>[number];

function RoundList({ rows }: { rows: Round[] }) {
  return (
    <ul className="divide-y divide-line-soft">
      {rows.map((r) => {
        const metaBadges = contestMetaBadges("minidiv", r.deliveryMode, r.venue, r.problemSource);
        return (
          <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <Badge tone={STATUS_TONE[r.status] ?? "neutral"} className="w-20 justify-center uppercase">
              {r.status}
            </Badge>
            <div className="min-w-44 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Link href={`/minidiv/${r.id}`} className="font-semibold text-title hover:underline">
                  {r.title}
                </Link>
                {metaBadges.map((b) => (
                  <Badge key={b.label} tone={b.tone}>
                    {b.label}
                  </Badge>
                ))}
              </div>
              <div className="text-xs text-ink/75">
                by {r.host} · {r.players} player{r.players === 1 ? "" : "s"} · {r.problemCount} problems · {r.durationMin} min
                {r.startsAt ? ` · ${weekdayTimeFmt.format(r.startsAt)}` : ""}
                {r.winner ? ` · 🏆 ${r.winner}` : ""}
              </div>
            </div>
            <div className="flex w-full justify-end sm:w-auto">
              <ButtonLink href={`/minidiv/${r.id}`} variant={r.status === "lobby" ? "primary" : "secondary"} size="sm">
                {r.status === "lobby" ? "Join ▶" : r.status === "running" ? "Standings ▶" : "Open"}
              </ButtonLink>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default async function MinidivPage({ searchParams }: PageProps<"/minidiv">) {
  const sp = await searchParams;
  const me = await requireUser();
  const [gate, policy] = await Promise.all([checkFeature("minidiv"), currentPolicy()]);
  if (!gate.visible) return <FeatureUnavailable title="Mini Div" decision={gate} />;
  const canUsePolygon = canUsePolygonFromPolicy(policy.can);
  const tab: Tab = sp.tab === "host" && gate.writable ? "host" : "join";
  const [rows, canProctor] = await Promise.all([listMinidivs(), canManageIdeContest(me)]);
  const open = rows.filter((r) => r.status === "lobby" || r.status === "running");
  const past = rows.filter((r) => r.status === "finished" || r.status === "cancelled");
  const visibleTabs = (Object.keys(TABS) as Tab[]).filter((t) => t !== "host" || gate.writable);

  return (
    <div className="space-y-6">
      <FeatureReadOnlyBanner title="Mini Div" decision={gate} />
      <PageHeader
        icon={<Pxl mood="wow" size={56} />}
        title="Mini Div"
        subtitle="Quick timed contests with friends: auto-picked Codeforces rounds or curated Polygon sets with live ICPC standings."
        actions={
          <>
            <ButtonLink href="/contests?source=psut&kind=minidiv" variant="ghost" size="sm">
              ← All Contests
            </ButtonLink>
            {tab === "join" && gate.writable && (
              <ButtonLink href={canUsePolygon ? "/contests?create=minidiv" : "/minidiv?tab=host"} variant="primary" size="sm">
                + Host a Mini Div
              </ButtonLink>
            )}
          </>
        }
      />

      {visibleTabs.length > 1 && (
        <Tabs
          label="Mini Div"
          tabs={visibleTabs.map((t) => ({
            ...TABS[t],
            href: t === "join" ? "/minidiv" : "/minidiv?tab=host",
            current: t === tab,
            count: t === "join" ? open.length : undefined,
          }))}
        />
      )}

      {tab === "join" ? (
        <div className="space-y-6">
          <Window title={`Open Now (${open.length})`} tour="div-rounds">
            {open.length === 0 ? (
              <Empty
                mood="happy"
                action={gate.writable ? { href: canUsePolygon ? "/contests?create=minidiv" : "/minidiv?tab=host", label: "Host a Mini Div" } : undefined}
              >
                No Mini Div is open right now. Host one and invite your friends!
              </Empty>
            ) : (
              <RoundList rows={open} />
            )}
          </Window>
          {past.length > 0 && (
            <Window title={`Past Rounds (${past.length})`}>
              <RoundList rows={past} />
            </Window>
          )}
        </div>
      ) : (
        <Window title="Host a Mini Div" tour="div-form">
          {canUsePolygon && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-line-soft bg-subtle/60 px-3 py-2 text-xs text-ink/85">
              <span>Want to host a native Polygon Mini Div from the Problem Vault?</span>
              <ButtonLink href="/contests?create=minidiv&source=polygon" variant="secondary" size="sm">
                Open Polygon Creator →
              </ButtonLink>
            </div>
          )}
          {me.cfHandle ? (
            <>
              <CreateForm counts={COUNTS} durations={DURATIONS} canEnableContestMode={canProctor} />
              <p className="mt-4 max-w-3xl text-sm leading-relaxed text-ink/75">
                Any number of players can join the lobby. At the start, PXL picks problems within ±300 of the players&apos;
                average rating (plus your difficulty choice) that no player has solved, ordered A (easiest) to the hardest. By letter,
                A is a real A from a round of the division you chose, B a B from another round, and so on.
                Scoring: problems solved, then penalty (minutes to accepted + 20 per wrong try). One player is enough: solo, it&apos;s a timed practice round.
              </p>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <ButtonLink href="/me?tab=accounts" variant="primary" size="sm">
                Link your handle
              </ButtonLink>
              <span className="text-ink/80">to host a Codeforces Mini Div.</span>
            </div>
          )}
        </Window>
      )}
    </div>
  );
}
