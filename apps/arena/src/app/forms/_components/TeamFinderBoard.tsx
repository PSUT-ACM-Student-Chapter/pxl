"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { suggestTeamsFromSeekers, type TeamFinderPairingMode, type TeamSeeker } from "@/lib/form-schema";

type ContactPerson = {
  name: string;
  handle?: string | null;
  rating?: number | null;
  email?: string | null;
  discordId?: string | null;
};

function ContactDetailsBlock({
  person,
  heading,
  keyPrefix,
  copiedKey,
  onCopy,
}: {
  person: ContactPerson;
  heading?: string;
  keyPrefix: string;
  copiedKey: string | null;
  onCopy: (key: string, text: string) => void;
}) {
  return (
    <div className="space-y-1.5 text-[11px]">
      {heading && (
        <div className="flex flex-wrap items-center justify-between gap-1">
          <p className="font-pixel text-[8px] text-title">{heading}</p>
          <span className="font-semibold text-ink">
            {person.name}
            {person.handle ? ` (@${person.handle})` : ""}
            {person.rating != null ? ` · CF ${person.rating}` : ""}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {person.handle && (
          <Link
            href={`/u/${encodeURIComponent(person.handle)}`}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 border border-acm bg-surface px-2 py-0.5 font-semibold text-acm-dark hover:bg-sky/30"
          >
            👤 Arena Profile ↗
          </Link>
        )}

        {person.discordId ? (
          <>
            <a
              href={`https://discord.com/users/${person.discordId}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 border border-line/40 bg-surface px-2 py-0.5 font-semibold text-title hover:bg-sky/30"
            >
              💬 Discord ↗
            </a>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCopy(`${keyPrefix}-discord`, `<@${person.discordId}>`);
              }}
              className="border border-ink/20 bg-surface px-1.5 py-0.5 text-ink/75 hover:border-acm hover:text-ink"
              title="Copy Discord mention"
            >
              {copiedKey === `${keyPrefix}-discord` ? "✔ Copied" : "Copy Discord"}
            </button>
          </>
        ) : (
          <span className="text-ink/50">Discord not linked</span>
        )}
      </div>

      {person.email && (
        <div className="flex items-center justify-between gap-2 bg-surface/80 px-2 py-1">
          <a
            href={`mailto:${person.email}`}
            onClick={(e) => e.stopPropagation()}
            className="truncate text-ink underline decoration-ink/30 hover:text-acm-dark"
          >
            ✉ {person.email}
          </a>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCopy(`${keyPrefix}-email`, person.email!);
            }}
            className="shrink-0 font-semibold text-acm-dark underline hover:text-acm"
          >
            {copiedKey === `${keyPrefix}-email` ? "✔ Copied" : "Copy"}
          </button>
        </div>
      )}
    </div>
  );
}

export function TeamFinderBoard({
  seekers,
  teamSize = 3,
  pairingMode = "similar",
  autoSuggest = true,
  viewerUserId,
  managerView = false,
}: {
  seekers: TeamSeeker[];
  teamSize?: number;
  pairingMode?: TeamFinderPairingMode;
  autoSuggest?: boolean;
  viewerUserId?: string | null;
  managerView?: boolean;
}) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const pairs = useMemo(() => seekers.filter((s) => s.status === "need_1"), [seekers]);
  const solos = useMemo(() => seekers.filter((s) => s.status === "solo"), [seekers]);
  const suggestions = useMemo(
    () => (autoSuggest ? suggestTeamsFromSeekers(seekers, teamSize, pairingMode) : []),
    [seekers, teamSize, pairingMode, autoSuggest],
  );

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      window.prompt("Copy:", text);
    }
  }

  function copyAllSuggestions() {
    const lines = suggestions.map((s) => {
      const names = s.members
        .map((m) => `${m.name}${m.handle ? ` (@${m.handle})` : ""}${m.rating ? ` [${m.rating}]` : ""}`)
        .join(" + ");
      return `${s.label}${s.avgRating ? ` (avg ${s.avgRating})` : ""}: ${names}`;
    });
    void copyText("all_suggestions", lines.join("\n"));
  }

  return (
    <div id="team-finder" className="space-y-4">
      <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-pixel text-[10px] text-title">🤝 LOOKING FOR A TEAM ({seekers.length})</h2>
            <p className="mt-0.5 text-xs text-ink/75">
              {pairs.length} pair{pairs.length === 1 ? "" : "s"} needing a 3rd · {solos.length} solo player
              {solos.length === 1 ? "" : "s"} searching · Click any card for Discord, email &amp; profile
            </p>
          </div>
          {managerView && suggestions.length > 0 && (
            <button type="button" onClick={copyAllSuggestions} className="chip text-xs">
              {copiedKey === "all_suggestions" ? "✔ COPIED PAIRINGS" : "📋 COPY SUGGESTED TEAMS"}
            </button>
          )}
        </div>

        {seekers.length === 0 ? (
          <p className="mt-4 border-t border-ink/10 pt-4 text-center text-xs text-ink/65">
            Nobody is searching for a team yet — when students register as Solo or Team of 2, they&apos;ll appear here.
          </p>
        ) : (
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {seekers.map((s) => {
              const isMe = Boolean(viewerUserId && s.userId === viewerUserId);
              const isExpanded = expandedId === s.responseId;
              return (
                <div
                  key={s.responseId}
                  onClick={() => setExpandedId((cur) => (cur === s.responseId ? null : s.responseId))}
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setExpandedId((cur) => (cur === s.responseId ? null : s.responseId));
                    }
                  }}
                  className={`flex cursor-pointer flex-col justify-between gap-2 border-2 p-3 text-xs transition-colors ${
                    isExpanded
                      ? "border-acm bg-sky/15"
                      : isMe
                        ? "border-acm/70 bg-sky/20 hover:border-acm"
                        : "border-ink/20 bg-panel/50 hover:border-acm"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-semibold text-title">
                        {s.name}
                        {isMe && <span className="ml-1 text-[10px] text-acm-dark">(You)</span>}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 font-pixel text-[7px] ${
                          s.status === "need_1" ? "bg-amber/40 text-ink" : "bg-sky/50 text-ink"
                        }`}
                      >
                        {s.status === "need_1" ? "PAIR · NEEDS 3RD" : "SOLO"}
                      </span>
                    </div>
                    <p className="text-[11px] text-ink/75">
                      {s.handle ? `@${s.handle}` : "No CF handle"}
                      {s.rating != null ? ` · CF ${s.rating}` : ""}
                      {s.teamName ? ` · Team "${s.teamName}"` : ""}
                    </p>
                    {s.teammate && (
                      <p className="text-[11px] text-ink/70">
                        With teammate: <strong className="text-ink">{s.teammate.name}</strong>
                        {s.teammate.handle ? ` (@${s.teammate.handle})` : ""}
                      </p>
                    )}
                    {s.note && <p className="italic text-ink/85">&ldquo;{s.note}&rdquo;</p>}
                  </div>

                  {isExpanded ? (
                    <div className="mt-1 space-y-3 border-t border-ink/15 pt-2.5">
                      <ContactDetailsBlock
                        person={s}
                        keyPrefix={s.responseId}
                        copiedKey={copiedKey}
                        onCopy={(k, t) => void copyText(k, t)}
                      />
                      {s.teammate && (
                        <div className="border-t border-dashed border-ink/20 pt-2">
                          <ContactDetailsBlock
                            person={s.teammate}
                            heading="TEAMMATE"
                            keyPrefix={`${s.responseId}-m2`}
                            copiedKey={copiedKey}
                            onCopy={(k, t) => void copyText(k, t)}
                          />
                        </div>
                      )}
                      <p className="text-right text-[10px] font-semibold text-ink/55">▴ Hide details</p>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink/10 pt-2 text-[11px] text-ink/70">
                      <span className="flex flex-wrap items-center gap-2">
                        {s.discordId && <span>💬 Discord</span>}
                        {s.email && <span>✉ Email</span>}
                        {s.handle && <span>👤 Profile</span>}
                      </span>
                      <span className="font-semibold text-acm-dark">▾ View contact</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {suggestions.length > 0 && (
        <div className="border-2 border-line bg-panel p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5">
          <p className="font-pixel text-[9px] text-title">⚡ SUGGESTED TEAM PAIRINGS (BY RATING)</p>
          <p className="mt-0.5 text-xs text-ink/75">
            Automatically matches pairs needing a 3rd with the closest-rated solo player, then groups remaining solos.
          </p>
          <div className="mt-3 space-y-2">
            {suggestions.map((team, idx) => {
              const involvesMe = Boolean(viewerUserId && team.members.some((m) => m.userId === viewerUserId));
              return (
                <div
                  key={`${team.label}-${idx}`}
                  className={`flex flex-wrap items-center justify-between gap-2 border-2 px-3 py-2 text-xs ${
                    involvesMe ? "border-acm bg-sky/25" : "border-ink/20 bg-surface"
                  }`}
                >
                  <div>
                    <span className="font-semibold text-title">
                      {team.label}
                      {involvesMe && <span className="ml-1.5 bg-acm px-1.5 py-0.5 text-[9px] text-white">YOUR MATCH</span>}
                    </span>
                    <p className="mt-0.5 text-ink/80">
                      {team.members
                        .map((m) => `${m.name}${m.handle ? ` (@${m.handle})` : ""}${m.rating ? ` [${m.rating}]` : ""}`)
                        .join("  +  ")}
                    </p>
                  </div>
                  {team.avgRating != null && (
                    <span className="bg-panel px-2 py-0.5 font-semibold text-ink/80">Avg CF {team.avgRating}</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
