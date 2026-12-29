"use client";

import { useActionState, useEffect, useId, useMemo, useRef, useState } from "react";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { Badge } from "@/components/ui";
import {
  duelProblemHref,
  formatDuelProblemBadge,
  parseDuelProblemInput,
} from "@/lib/duel-problems";
import { PROBLEM_RATINGS } from "@/lib/scoring";
import { challenge, type ChallengeState } from "./actions";

export type FixedDuelProblem = {
  key: string;
  name: string;
  rating: number | null;
  url?: string | null;
};

type SearchHit = {
  key: string;
  name: string;
  rating: number | null;
};

type SelectedProblem = {
  /** Raw value submitted to the server (canonical key or full CF Group/Contest URL). */
  value: string;
  key: string;
  name: string | null;
  rating: number | null;
  url: string;
  fromGitGud?: boolean;
};

type PickerOption =
  | {
      id: string;
      kind: "parsed";
      code: string;
      label: string;
      badge: string;
    }
  | {
      id: string;
      kind: "hit";
      hit: SearchHit;
      code: string;
      badge: string;
    };

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber";

export function ChallengeForm({
  members,
  defaultOpponent,
  defaultRating,
  durations,
  fixedProblem,
  canHostRated = false,
  hasCfHandle = true,
}: {
  members: { handle: string; name: string }[];
  defaultOpponent?: string;
  defaultRating: number;
  durations: readonly number[];
  fixedProblem?: FixedDuelProblem | null;
  canHostRated?: boolean;
  hasCfHandle?: boolean;
}) {
  const [state, action] = useActionState<ChallengeState, FormData>(challenge, undefined);
  const [setupMode, setSetupMode] = useState<"direct" | "host">(hasCfHandle ? "direct" : "host");
  const [mode, setMode] = useState<"random" | "pick">(fixedProblem || !hasCfHandle ? "pick" : "random");
  const [opponent, setOpponent] = useState(defaultOpponent ?? "");
  const [player1, setPlayer1] = useState(defaultOpponent ?? "");
  const [player2, setPlayer2] = useState("");
  const [rating, setRating] = useState(String(defaultRating));
  const [duration, setDuration] = useState("60");
  const [ratedDirect, setRatedDirect] = useState(true);
  const [ratedHost, setRatedHost] = useState(false);
  const [ideContestMode, setIdeContestMode] = useState(false);
  const [ideStrictMode, setIdeStrictMode] = useState(false);
  const [selected, setSelected] = useState<SelectedProblem | null>(() =>
    fixedProblem
      ? {
          value: fixedProblem.url && fixedProblem.url.includes("/group/") ? fixedProblem.url : fixedProblem.key,
          key: fixedProblem.key,
          name: fixedProblem.name,
          rating: fixedProblem.rating,
          url: duelProblemHref(fixedProblem.key, fixedProblem.url),
          fromGitGud: true,
        }
      : null,
  );
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const listboxId = useId();
  const pickerInputRef = useRef<HTMLInputElement>(null);
  const directRadioRef = useRef<HTMLButtonElement>(null);
  const hostRadioRef = useRef<HTMLButtonElement>(null);
  const randomRadioRef = useRef<HTMLButtonElement>(null);
  const pickRadioRef = useRef<HTMLButtonElement>(null);
  const blurTimerRef = useRef<number | null>(null);

  const parsedPasted = useMemo(() => parseDuelProblemInput(query), [query]);

  useEffect(() => {
    return () => {
      if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (mode !== "pick" || selected) return;
    const term = query.trim();
    const skipRemoteSearch =
      term.length < 2 ||
      /^https?:\/\//i.test(term) ||
      Boolean(parsedPasted?.groupCode) ||
      Boolean(parsedPasted?.isGym);
    if (skipRemoteSearch) {
      const t = window.setTimeout(() => {
        setHits([]);
        setSearching(false);
        setSearchError(null);
      }, 0);
      return () => window.clearTimeout(t);
    }
    const ctl = new AbortController();
    const t = window.setTimeout(() => {
      setSearching(true);
      setSearchError(null);
      fetch(`/api/duels/problems?q=${encodeURIComponent(term)}`, { signal: ctl.signal })
        .then(async (r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as { problems?: SearchHit[] };
        })
        .then((data) => {
          setHits(Array.isArray(data.problems) ? data.problems : []);
          setActiveIdx(0);
        })
        .catch(() => {
          if (!ctl.signal.aborted) {
            setHits([]);
            setSearchError("Search unavailable right now — you can still paste a problem ID or URL.");
          }
        })
        .finally(() => {
          if (!ctl.signal.aborted) setSearching(false);
        });
    }, 240);
    return () => {
      window.clearTimeout(t);
      ctl.abort();
    };
  }, [mode, query, selected, parsedPasted]);

  const chooseHit = (hit: SearchHit) => {
    setSelected({
      value: hit.key,
      key: hit.key,
      name: hit.name,
      rating: hit.rating,
      url: duelProblemHref(hit.key),
    });
    setQuery("");
    setHits([]);
    setSearchError(null);
    setDropdownOpen(false);
  };

  const chooseParsed = () => {
    if (!parsedPasted) return;
    const localMatch = hits.find((h) => h.key === parsedPasted.problemKey);
    const value =
      parsedPasted.groupCode || parsedPasted.explicitContestUrl
        ? parsedPasted.problemUrl
        : parsedPasted.problemKey;
    setSelected({
      value,
      key: parsedPasted.problemKey,
      name: localMatch?.name ?? null,
      rating: localMatch?.rating ?? null,
      url: parsedPasted.problemUrl,
    });
    setQuery("");
    setHits([]);
    setSearchError(null);
    setDropdownOpen(false);
  };

  // Unify parsed pasted URL/ID + search hits into one navigable combobox list.
  const options = useMemo<PickerOption[]>(() => {
    const out: PickerOption[] = [];
    if (parsedPasted && !hits.some((h) => h.key === parsedPasted.problemKey)) {
      const badge = formatDuelProblemBadge({
        key: parsedPasted.problemKey,
        rating: null,
        url: parsedPasted.problemUrl,
      });
      out.push({
        id: `${listboxId}-parsed`,
        kind: "parsed",
        code: badge.code,
        label: badge.isGroup
          ? "private CF Group"
          : badge.isGym
            ? "public Gym"
            : "verify on Codeforces",
        badge: badge.label,
      });
    }
    for (const hit of hits) {
      const badge = formatDuelProblemBadge(hit);
      out.push({
        id: `${listboxId}-hit-${hit.key}`,
        kind: "hit",
        hit,
        code: badge.code,
        badge: badge.label,
      });
    }
    return out;
  }, [parsedPasted, hits, listboxId]);

  const trimmedQuery = query.trim();
  const showEmpty = !searching && !searchError && trimmedQuery.length >= 2 && options.length === 0;
  const listboxVisible = dropdownOpen && (options.length > 0 || searching || Boolean(searchError) || showEmpty);
  const safeActiveIdx = Math.min(activeIdx, Math.max(0, options.length - 1));
  const activeOptionId = listboxVisible && options[safeActiveIdx] ? options[safeActiveIdx].id : undefined;

  // Value actually submitted in the hidden `problem` field when in `pick` mode:
  const submittedProblemValue =
    mode === "pick"
      ? (selected?.value ??
          (parsedPasted
            ? parsedPasted.groupCode || parsedPasted.explicitContestUrl
              ? parsedPasted.problemUrl
              : parsedPasted.problemKey
            : trimmedQuery))
      : "";

  const selectedBadge = selected ? formatDuelProblemBadge(selected) : null;
  const isHostMode = setupMode === "host";

  const switchSetupMode = (next: "direct" | "host", focusButton = false) => {
    if (next === "direct" && !hasCfHandle) return;
    setSetupMode(next);
    if (next === "host" && !selected) {
      setMode("pick");
    } else if (next === "direct" && !selected && !query.trim()) {
      setMode("random");
    }
    if (focusButton) {
      window.setTimeout(() => {
        (next === "direct" ? directRadioRef : hostRadioRef).current?.focus();
      }, 0);
    }
  };

  const switchMode = (next: "random" | "pick", focusButton = false) => {
    setMode(next);
    if (focusButton) {
      window.setTimeout(() => {
        (next === "random" ? randomRadioRef : pickRadioRef).current?.focus();
      }, 0);
    }
  };

  const selectOption = (opt: PickerOption) => {
    if (opt.kind === "parsed") chooseParsed();
    else chooseHit(opt.hit);
  };

  return (
    <form
      action={action}
      onSubmit={(e) => {
        const fd = new FormData(e.currentTarget);
        captureArenaEvent("duel_challenged", {
          rating: Number(fd.get("rating")) || selected?.rating || defaultRating,
          duration: Number(fd.get("duration")) || 60,
          rated: isHostMode ? canHostRated && fd.get("rated") === "on" : mode === "random" && fd.get("rated") === "on",
          from_gitgud: Boolean(selected?.fromGitGud),
          custom_problem: mode === "pick",
          host_blind: isHostMode,
        });
      }}
      className="space-y-4"
    >
      <input type="hidden" name="setupMode" value={setupMode} />

      {/* Top-level setup mode: Direct 1v1 vs Host Blind Duel for 2 players */}
      <div>
        <span className="label block">Duel type</span>
        <div
          role="radiogroup"
          aria-label="Duel setup mode"
          className="mt-1 grid grid-cols-2 gap-1.5 rounded-[2px] border-2 border-line bg-surface p-1"
        >
          <button
            ref={directRadioRef}
            type="button"
            role="radio"
            aria-checked={!isHostMode}
            disabled={!hasCfHandle}
            tabIndex={!isHostMode && hasCfHandle ? 0 : -1}
            onClick={() => switchSetupMode("direct")}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowUp") {
                e.preventDefault();
                switchSetupMode("host", true);
              }
            }}
            className={`min-h-9 rounded-[2px] px-2.5 py-1.5 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
              !hasCfHandle
                ? "cursor-not-allowed text-ink/40"
                : !isHostMode
                  ? "cursor-pointer bg-acm-hover text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                  : "cursor-pointer text-ink/80 hover:bg-subtle hover:text-title"
            }`}
          >
            ⚔ Play 1v1
          </button>
          <button
            ref={hostRadioRef}
            type="button"
            role="radio"
            aria-checked={isHostMode}
            tabIndex={isHostMode ? 0 : -1}
            onClick={() => switchSetupMode("host")}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "ArrowRight" || e.key === "ArrowDown") {
                e.preventDefault();
                if (hasCfHandle) switchSetupMode("direct", true);
              }
            }}
            className={`min-h-9 cursor-pointer rounded-[2px] px-2.5 py-1.5 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
              isHostMode
                ? "bg-acm-hover text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                : "text-ink/80 hover:bg-subtle hover:text-title"
            }`}
          >
            🎭 Host blind (2 players)
          </button>
        </div>
        {!hasCfHandle && (
          <p className="mt-1 text-xs text-ink/70">
            Link a Codeforces handle to play 1v1 directly. You can host blind duels for two members right away.
          </p>
        )}
      </div>

      <datalist id="members">
        {members.map((m) => (
          <option key={m.handle} value={m.handle}>{m.name}</option>
        ))}
      </datalist>

      {isHostMode ? (
        <div className="space-y-3 rounded-[2px] border-2 border-line bg-surface p-3">
          <p className="text-xs text-ink/80">
            Set up a blind duel between two other Arena members. The problem stays <strong>hidden from both players</strong> until they both accept and the 20s countdown ends.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label block" htmlFor="player1">Player 1 (CF handle)</label>
              <input
                id="player1"
                name="player1"
                list="members"
                required
                value={player1}
                onChange={(e) => setPlayer1(e.target.value)}
                className="field mt-1"
                autoComplete="off"
              />
            </div>
            <div>
              <label className="label block" htmlFor="player2">Player 2 (CF handle)</label>
              <input
                id="player2"
                name="player2"
                list="members"
                required
                value={player2}
                onChange={(e) => setPlayer2(e.target.value)}
                className="field mt-1"
                autoComplete="off"
              />
            </div>
          </div>
        </div>
      ) : (
        <div>
          <label className="label block" htmlFor="opponent">Opponent (Codeforces handle)</label>
          <input
            id="opponent"
            name="opponent"
            list="members"
            required
            value={opponent}
            onChange={(e) => setOpponent(e.target.value)}
            className="field mt-1"
            autoComplete="off"
          />
        </div>
      )}

      {/* Mode toggle: Random by rating vs Pick a problem */}
      <div>
        <span className="label block">Problem mode</span>
        <div
          role="radiogroup"
          aria-label="Duel problem mode"
          className="mt-1 grid grid-cols-2 gap-1.5 rounded-[2px] border-2 border-line bg-surface p-1"
        >
          <button
            ref={randomRadioRef}
            type="button"
            role="radio"
            aria-checked={mode === "random"}
            tabIndex={mode === "random" ? 0 : -1}
            onClick={() => switchMode("random")}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowUp") {
                e.preventDefault();
                switchMode("pick", true);
              }
            }}
            className={`min-h-9 cursor-pointer rounded-[2px] px-2.5 py-1.5 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
              mode === "random"
                ? "bg-acm-hover text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                : "text-ink/80 hover:bg-subtle hover:text-title"
            }`}
          >
            🎲 Random by rating
          </button>
          <button
            ref={pickRadioRef}
            type="button"
            role="radio"
            aria-checked={mode === "pick"}
            tabIndex={mode === "pick" ? 0 : -1}
            onClick={() => switchMode("pick")}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "ArrowRight" || e.key === "ArrowDown") {
                e.preventDefault();
                switchMode("random", true);
              }
            }}
            className={`min-h-9 cursor-pointer rounded-[2px] px-2.5 py-1.5 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
              mode === "pick"
                ? "bg-acm-hover text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                : "text-ink/80 hover:bg-subtle hover:text-title"
            }`}
          >
            🎯 Pick a problem
          </button>
        </div>
      </div>

      {mode === "pick" && (
        <div className="space-y-2.5">
          <input type="hidden" name="problem" value={submittedProblemValue} />

          {selected && selectedBadge ? (
            <div className="rounded-[2px] border-2 border-line bg-amber/20 p-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selected.fromGitGud && !isHostMode && <Badge tone="warning">From GitGud</Badge>}
                    {isHostMode && <Badge tone="accent">Hidden from players</Badge>}
                    <a
                      href={selected.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="font-mono text-xs font-bold text-title underline hover:text-acm-dark"
                    >
                      {selectedBadge.code} ↗
                    </a>
                    <Badge tone={selectedBadge.isGym || selectedBadge.isGroup ? "accent" : "info"}>
                      {selectedBadge.label}
                    </Badge>
                    {!isHostMode && <Badge tone="neutral">Unrated</Badge>}
                  </div>
                  <p className="truncate font-semibold text-title">
                    {selected.name ?? "Title verified on Codeforces when sent"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelected(null);
                    setQuery("");
                    window.setTimeout(() => pickerInputRef.current?.focus(), 0);
                  }}
                  aria-label="Change selected problem"
                  className={`inline-flex min-h-8 shrink-0 cursor-pointer items-center rounded-[2px] border border-line bg-panel px-2 font-mono text-xs font-semibold text-title hover:bg-subtle pointer-coarse:min-h-11 ${FOCUS_RING}`}
                >
                  Change
                </button>
              </div>
              <p className="mt-2 text-xs text-ink/80">
                {isHostMode
                  ? "Only you can see this problem before the countdown ends. If either player has already attempted it, we'll let you know privately so you can pick a fresh one."
                  : "Custom-problem duels are always unrated. Your opponent sees this problem before accepting, and neither player may have attempted it before."}
              </p>
            </div>
          ) : (
            <div className="relative">
              <label className="label block" htmlFor="duel-problem-search">
                Search problem or paste Codeforces / Gym / Group URL
              </label>
              <input
                ref={pickerInputRef}
                id="duel-problem-search"
                type="text"
                role="combobox"
                aria-expanded={listboxVisible}
                aria-controls={listboxId}
                aria-activedescendant={activeOptionId}
                aria-autocomplete="list"
                value={query}
                required={!selected}
                autoComplete="off"
                placeholder="e.g. 1950C, Watermelon, 1400, or https://codeforces.com/gym/…"
                onFocus={() => {
                  if (blurTimerRef.current !== null) {
                    window.clearTimeout(blurTimerRef.current);
                    blurTimerRef.current = null;
                  }
                  setDropdownOpen(true);
                }}
                onBlur={() => {
                  blurTimerRef.current = window.setTimeout(() => {
                    blurTimerRef.current = null;
                    setDropdownOpen(false);
                  }, 150);
                }}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setDropdownOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown" && options.length > 0) {
                    e.preventDefault();
                    setDropdownOpen(true);
                    setActiveIdx((i) => Math.min(i + 1, options.length - 1));
                  } else if (e.key === "ArrowUp" && options.length > 0) {
                    e.preventDefault();
                    setActiveIdx((i) => Math.max(i - 1, 0));
                  } else if (e.key === "Enter" && listboxVisible && options[safeActiveIdx]) {
                    e.preventDefault();
                    selectOption(options[safeActiveIdx]);
                  } else if (e.key === "Escape" && listboxVisible) {
                    e.preventDefault();
                    e.stopPropagation();
                    setDropdownOpen(false);
                  }
                }}
                className="field mt-1"
              />

              {listboxVisible && (
                <ul
                  id={listboxId}
                  role="listbox"
                  aria-label="Matching Codeforces problems"
                  onMouseDown={(e) => e.preventDefault()}
                  className="mt-1 max-h-56 overflow-auto rounded-[2px] border-2 border-line bg-panel shadow-[4px_4px_0_0_var(--color-shadow)]"
                >
                  {options.map((opt, i) => {
                    const isActive = i === safeActiveIdx;
                    return (
                      <li
                        key={opt.id}
                        id={opt.id}
                        role="option"
                        aria-selected={isActive}
                        onMouseMove={() => setActiveIdx(i)}
                        onClick={() => selectOption(opt)}
                        className={`flex min-h-9 cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors pointer-coarse:min-h-11 ${
                          isActive ? "bg-acm-hover text-white" : "text-ink hover:bg-subtle"
                        }`}
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {opt.kind === "parsed" ? (
                            <>
                              Use <span className="font-mono font-bold">{opt.code}</span> ({opt.label})
                            </>
                          ) : (
                            <>
                              <span className="font-mono font-bold">{opt.code}</span> <span>{opt.hit.name}</span>
                            </>
                          )}
                        </span>
                        <span
                          className={`shrink-0 rounded-[2px] border px-1.5 py-0.5 font-mono text-[11px] ${
                            isActive
                              ? "border-white/40 bg-black/20 text-white"
                              : "border-line-soft bg-surface text-ink/80"
                          }`}
                        >
                          {opt.badge}
                        </span>
                      </li>
                    );
                  })}
                  {searching && options.length === 0 && (
                    <li role="presentation" className="px-3 py-2 font-mono text-xs text-ink/65">
                      Searching problems…
                    </li>
                  )}
                  {searchError && (
                    <li role="presentation" className="px-3 py-2 text-xs text-signal">
                      {searchError}
                    </li>
                  )}
                  {showEmpty && (
                    <li role="presentation" className="px-3 py-2 text-xs text-ink/70">
                      No matching problem found. Paste any Codeforces, Gym, or Group URL/ID directly.
                    </li>
                  )}
                </ul>
              )}

              <p className="mt-1.5 text-xs text-ink/70">
                {isHostMode
                  ? "Search Codeforces problems or paste a problem, Gym, or Group URL. Hidden from both players until the countdown ends."
                  : "Search Codeforces problems or paste a problem, Gym, or Group URL. Always unrated, shown to your opponent before accepting, and blocked if either player has tried it."}
              </p>
            </div>
          )}
        </div>
      )}

      <div className={mode === "random" ? "grid grid-cols-2 gap-3" : ""}>
        {mode === "random" && (
          <div>
            <label className="label block" htmlFor="rating">Problem rating</label>
            <select
              id="rating"
              name="rating"
              value={rating}
              onChange={(e) => setRating(e.target.value)}
              className="field mt-1"
            >
              {PROBLEM_RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="label block" htmlFor="duration">Time limit</label>
          <select
            id="duration"
            name="duration"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            className="field mt-1"
          >
            {durations.map((d) => <option key={d} value={d}>{d} min</option>)}
          </select>
        </div>
      </div>

      {!isHostMode && mode === "random" && (
        <label className="flex cursor-pointer items-center gap-3 pointer-coarse:min-h-11">
          <input
            type="checkbox"
            name="rated"
            checked={ratedDirect}
            onChange={(e) => setRatedDirect(e.target.checked)}
            className="h-5 w-5 accent-acm"
          />
          <span>Rated (changes duel rating)</span>
        </label>
      )}

      {isHostMode && canHostRated && (
        <label className="flex cursor-pointer items-center gap-3 pointer-coarse:min-h-11">
          <input
            type="checkbox"
            name="rated"
            checked={ratedHost}
            onChange={(e) => setRatedHost(e.target.checked)}
            className="h-5 w-5 accent-acm"
          />
          <span className="flex flex-wrap items-center gap-2">
            <span>Rated (changes duel rating)</span>
            <Badge tone="accent">Coach / Organizer</Badge>
          </span>
        </label>
      )}

      <div className="space-y-2 border-2 border-line bg-surface p-3 text-sm">
        <label className="flex cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            name="ideContestMode"
            checked={ideContestMode}
            onChange={(e) => {
              const checked = e.target.checked;
              setIdeContestMode(checked);
              if (!checked) setIdeStrictMode(false);
            }}
            className="mt-0.5 h-4 w-4 accent-signal"
          />
          <span>
            <strong className="font-mono">Enable PXL IDE Contest Mode</strong>
            <span className="block text-xs text-ink/75">
              Proctor both players in PXL IDE: records pastes, tab switches, code snapshots, replay slider &amp; similarity check.
            </span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2.5 pl-6">
          <input
            type="checkbox"
            name="ideStrictMode"
            checked={ideStrictMode}
            onChange={(e) => {
              const checked = e.target.checked;
              setIdeStrictMode(checked);
              if (checked) setIdeContestMode(true);
            }}
            className="mt-0.5 h-4 w-4 accent-acm"
          />
          <span className="text-xs text-ink/80">
            <strong className="font-mono text-title">Strict Mode:</strong> a solve only counts with a real contest file in PXL IDE.
          </span>
        </label>
      </div>
      <SubmitButton pendingText="VERIFYING & SENDING…">
        {isHostMode ? "🎭 CREATE BLIND DUEL" : "⚔ SEND CHALLENGE"}
      </SubmitButton>
      {state?.error && <Flash>{state.error}</Flash>}
    </form>
  );
}
