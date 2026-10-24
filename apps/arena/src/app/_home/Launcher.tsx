import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import type { Equipped } from "@/lib/store-catalog";
import type { Today } from "@/lib/today";
import { dailyDone, DuelList, NextRound, QuestBox, TIER_COLOR, until } from "./parts";

const GAMES = [
  { href: "/duels", label: "DUEL", hint: "1v1, CPC scoring", icon: "⚔", color: "bg-signal text-white" },
  { href: "/minidiv", label: "MINI DIV", hint: "a tiny contest", icon: "♛", color: "bg-grape text-white" },
  { href: "/gitgud?tab=training", label: "TRAINING", hint: "the adaptive ladder", icon: "▲", color: "bg-phosphor" },
  { href: "/ide", label: "PXL IDE", hint: "write and test code", icon: "⌨", color: "bg-crt text-phosphor" },
  { href: "/gitgud?tab=store", label: "STORE", hint: "spend your GP", icon: "$", color: "bg-amber" },
  { href: "/leaderboard", label: "HIGH SCORES", hint: "where you stand", icon: "▤", color: "bg-acm text-white" },
];

/** B (arcade): a game launcher. Player card, today's quests as cartridges, then the games. */
export function Launcher({ handle, equipped, t }: { handle: string; equipped: Equipped; t: Today }) {
  const incoming = t.duels.filter((d) => d.incoming).length;
  return (
    <section aria-labelledby="launcher-title" className="space-y-6">
      <h1 id="launcher-title" className="sr-only">
        Today in the arena
      </h1>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <div className="crt space-y-3 p-5">
          <p className="font-pixel text-[10px] text-amber">PLAYER 1</p>
          <div className="flex items-center gap-3">
            <Avatar seed={handle} size={72} equipped={equipped} />
            <div className="min-w-0">
              <p className="truncate font-pixel text-sm text-paper">{handle}</p>
              <p className="text-xl">LV {t.level.level}</p>
            </div>
          </div>
          <div role="progressbar" aria-label={`Level ${t.level.level} progress`} aria-valuemin={0} aria-valuemax={t.level.need} aria-valuenow={t.level.into} className="h-4 border-2 border-phosphor">
            <div className="h-full bg-phosphor" style={{ width: `${Math.round(t.level.progress * 100)}%` }} />
          </div>
          <p className="text-lg">
            {t.level.into}/{t.level.need} XP
          </p>
          <dl className="grid grid-cols-3 gap-2 text-center">
            <div>
              <dt className="text-base text-glow">STREAK</dt>
              <dd className="font-pixel text-sm">{t.streak}</dd>
            </div>
            <div>
              <dt className="text-base text-glow">WEEK</dt>
              <dd className="font-pixel text-sm">{t.week.rank ? `#${t.week.rank}` : "–"}</dd>
            </div>
            <div>
              <dt className="text-base text-glow">COINS</dt>
              <dd className="font-pixel text-sm">{t.wallet}</dd>
            </div>
          </dl>
        </div>

        <div className="space-y-3">
          <h2 className="font-pixel text-xs text-title">
            TODAY&apos;S QUESTS <span className="font-term text-lg text-ink/75">· daily gud #{t.daily.number}, {dailyDone(t)}/4, resets in {until(t.daily.end)}</span>
          </h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {t.daily.tiers.map((d) => (
              <li key={d.tier}>
                <Link
                  href="/gitgud?tab=daily"
                  className={`tile block h-full border-[3px] border-ink p-3 shadow-[4px_4px_0_0_var(--color-shadow)] ${d.mine ? "bg-phosphor" : "bg-panel"}`}
                >
                  <span className={`inline-block border-2 border-ink px-1 font-pixel text-[9px] ${TIER_COLOR[d.tier] ?? "bg-sky"}`}>{d.tier}</span>
                  <span className="mt-2 block truncate text-sm font-semibold">{d.name}</span>
                  <span className="block font-pixel text-[9px]">{d.mine ? `✓ CLEARED #${d.mine.rank}` : `${d.solvers} CLEARED`}</span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="window p-4">
            <p className="mb-2 font-pixel text-[10px] text-title">YOUR GITGUD</p>
            <QuestBox t={t} />
          </div>
        </div>
      </div>

      <div>
        <h2 className="mb-3 font-pixel text-xs text-title">SELECT GAME</h2>
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {GAMES.map((g) => (
            <li key={g.href}>
              <Link href={g.href} className="tile relative flex h-full flex-col items-center gap-2 border-[3px] border-ink bg-panel p-4 text-center shadow-[4px_4px_0_0_var(--color-shadow)]">
                <span aria-hidden className={`grid h-12 w-12 place-items-center border-2 border-ink text-2xl ${g.color}`}>
                  {g.icon}
                </span>
                <span className="font-pixel text-[10px]">{g.label}</span>
                <span className="text-xs text-ink/75">{g.hint}</span>
                {g.label === "DUEL" && incoming > 0 && (
                  <span className="absolute -top-2 -right-2 border-2 border-ink bg-signal px-1.5 font-pixel text-[9px] text-white">{incoming}</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </div>

      <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
        <div className="window p-4">
          <p className="mb-2 font-pixel text-[10px] text-title">DUELS</p>
          <DuelList t={t} />
        </div>
        <div className="window p-4">
          <p className="mb-2 font-pixel text-[10px] text-title">NEXT ROUND</p>
          <NextRound t={t} />
        </div>
      </div>
    </section>
  );
}
