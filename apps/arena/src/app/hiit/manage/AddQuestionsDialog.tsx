"use client";

import { startTransition, useActionState, useEffect, useMemo, useRef, useState } from "react";
import { ClientTabs } from "@pxl/ui/ClientTabs";
import { Dialog } from "@pxl/ui/Dialog";
import { Badge, Button, Inset } from "@/components/ui";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { hiitDraftStorageKey } from "@/lib/hiit-rules";
import { parseProblemsBulk, parseProblemUrl } from "@/lib/track-input";
import { addHiitDays, type HiitState } from "../actions";

type SearchHit = { key: string; name: string; rating: number | null };

const KIND_BADGE: Record<"cf" | "gym" | "group" | "external", { label: string; tone: "info" | "warning" | "accent" | "neutral" }> = {
  cf: { label: "CF", tone: "info" },
  gym: { label: "GYM", tone: "warning" },
  group: { label: "GROUP", tone: "accent" },
  external: { label: "LINK", tone: "neutral" },
};

/**
 * Unified "+ Add Questions" modal for `/hiit/manage`:
 * - Tab 1 ("Search / Single"): live Codeforces search, shorthand ID (`1950C`), or Gym/Group/URL + full metadata in one step.
 * - Tab 2 ("Bulk Paste"): localStorage-persisted draft per edition (never lost on tab/view/campaign switch) + live parsed preview.
 */
export function AddQuestionsDialog({
  open,
  onClose,
  editionId,
  editionName,
  defaultTab = "single",
  targetDayNumber,
  openSlotNumbers,
  onDraftChange,
  onSuccessMessage,
}: {
  open: boolean;
  onClose: () => void;
  editionId: string;
  editionName: string;
  defaultTab?: "single" | "bulk";
  targetDayNumber: number | null;
  openSlotNumbers: number[];
  onDraftChange?: (hasDraft: boolean) => void;
  onSuccessMessage?: (msg: string) => void;
}) {
  const [submitting, setSubmitting] = useState(false);

  const handleSuccess = (msg: string) => {
    onSuccessMessage?.(msg);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      disableClose={submitting}
      title={targetDayNumber ? `Add Question · Day ${targetDayNumber}` : `Add Questions · ${editionName}`}
      icon="＋"
      size="lg"
    >
      <ClientTabs
        key={`${editionId}-${defaultTab}-${targetDayNumber ?? "auto"}`}
        label="Add HIIT questions mode"
        defaultId={defaultTab}
        panels={[
          {
            id: "single",
            label: "Search / Single",
            icon: "🔍",
            content: (
              <SingleQuestionForm
                editionId={editionId}
                targetDayNumber={targetDayNumber}
                openSlotNumbers={openSlotNumbers}
                onPendingChange={setSubmitting}
                onSuccess={handleSuccess}
              />
            ),
          },
          {
            id: "bulk",
            label: "Bulk Paste",
            icon: "📋",
            content: (
              <BulkPasteForm
                editionId={editionId}
                targetDayNumber={targetDayNumber}
                openSlotNumbers={openSlotNumbers}
                onDraftChange={onDraftChange}
                onPendingChange={setSubmitting}
                onSuccess={handleSuccess}
              />
            ),
          },
        ]}
      />
    </Dialog>
  );
}

function SingleQuestionForm({
  editionId,
  targetDayNumber,
  openSlotNumbers,
  onPendingChange,
  onSuccess,
}: {
  editionId: string;
  targetDayNumber: number | null;
  openSlotNumbers: number[];
  onPendingChange: (p: boolean) => void;
  onSuccess: (msg: string) => void;
}) {
  const [state, action, pending] = useActionState<HiitState, FormData>(addHiitDays, undefined);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [title, setTitle] = useState("");
  const [rating, setRating] = useState("");
  const [slot, setSlot] = useState<string>(targetDayNumber ? String(targetDayNumber) : "");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const closedRef = useRef(false);

  const parsed = useMemo(() => (query.trim() ? parseProblemUrl(query) : null), [query]);

  useEffect(() => {
    onPendingChange(pending);
    return () => onPendingChange(false);
  }, [pending, onPendingChange]);

  useEffect(() => {
    if (state?.ok && !closedRef.current) {
      closedRef.current = true;
      const okMsg = state.ok;
      const t = setTimeout(() => onSuccess(okMsg), 250);
      return () => clearTimeout(t);
    }
  }, [state, onSuccess]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || q.startsWith("http://") || q.startsWith("https://")) {
      const t = setTimeout(() => {
        setHits([]);
        setSearching(false);
        setSearchedQuery("");
      }, 0);
      return () => clearTimeout(t);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/hiit/problems?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
        if (res.ok) {
          const data = (await res.json()) as { problems?: SearchHit[] };
          setHits(data.problems ?? []);
          setSearchedQuery(q);
        }
      } catch {
        // Ignore aborted fetches.
      } finally {
        if (!ctrl.signal.aborted) setSearching(false);
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  const pickHit = (hit: SearchHit) => {
    setQuery(hit.key.replace("-", ""));
    setTitle(hit.name);
    setRating(hit.rating != null ? String(hit.rating) : "");
    setHits([]);
    setSearchedQuery("");
  };

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    closedRef.current = false;
    const form = new FormData(e.currentTarget);
    startTransition(() => action(form));
  };

  const showEmptyHits = !searching && hits.length === 0 && searchedQuery.length >= 2 && searchedQuery === query.trim() && !parsed;

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <input type="hidden" name="editionId" value={editionId} />
      <input type="hidden" name="mode" value="single" />

      <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
        <div className="min-w-0">
          <label className="label block" htmlFor={`hiit-single-q-${editionId}`}>
            Search Codeforces or paste ID / URL
          </label>
          <input
            id={`hiit-single-q-${editionId}`}
            name="problemInput"
            required
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. 1950C, Watermelon, 1400, or https://codeforces.com/gym/…"
            className="field mt-1 w-full"
            autoComplete="off"
          />
        </div>
        <div className="min-w-0">
          <label className="label block" htmlFor={`hiit-single-slot-${editionId}`}>
            Day slot
          </label>
          <select
            id={`hiit-single-slot-${editionId}`}
            name="targetDayNumber"
            value={slot}
            onChange={(e) => setSlot(e.target.value)}
            className="field mt-1 w-full"
          >
            <option value="">Next open slot</option>
            {openSlotNumbers.map((n) => (
              <option key={n} value={n}>
                Day {n} (open)
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Live parsed indicator */}
      {parsed && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink/80">
          <Badge tone={KIND_BADGE[parsed.kind].tone}>{KIND_BADGE[parsed.kind].label}</Badge>
          <span className="font-mono">{parsed.problemKey ?? parsed.fallbackTitle}</span>
          {parsed.kind === "gym" && <span className="text-ink/70">· Auto-verifies via CF &amp; club fallback</span>}
          {parsed.kind === "group" && <span className="text-ink/70">· Verifies via CF key + manual check fallback</span>}
        </div>
      )}

      {/* Live CF search dropdown */}
      {(searching || hits.length > 0 || showEmptyHits) && (
        <div aria-live="polite" className="max-h-52 overflow-y-auto border-2 border-line bg-panel">
          {searching && hits.length === 0 ? (
            <p className="px-3 py-2 text-xs text-ink/70">Searching synced Codeforces problems…</p>
          ) : showEmptyHits ? (
            <p className="px-3 py-2 text-xs text-ink/70">No synced CF matches. You can still paste any CF/Gym/Group or external https:// link.</p>
          ) : (
            <ul className="divide-y divide-line/15">
              {hits.map((h) => (
                <li key={h.key}>
                  <button
                    type="button"
                    onClick={() => pickHit(h)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-subtle focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber"
                  >
                    <span className="min-w-0 truncate">
                      <span className="mr-2 font-mono text-xs font-bold text-acm-dark">{h.key.replace("-", "")}</span>
                      <span className="text-title">{h.name}</span>
                    </span>
                    <Badge tone={h.rating != null ? "info" : "neutral"}>{h.rating != null ? `*${h.rating}` : "Unrated"}</Badge>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="min-w-0 sm:col-span-2">
          <label className="label block" htmlFor={`hiit-single-title-${editionId}`}>
            Custom title <span className="font-normal normal-case text-ink/70">(optional — auto-fills for CF)</span>
          </label>
          <input
            id={`hiit-single-title-${editionId}`}
            name="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={140}
            placeholder="Auto-detected from Codeforces"
            className="field mt-1 w-full"
          />
        </div>
        <div className="min-w-0">
          <label className="label block" htmlFor={`hiit-single-rating-${editionId}`}>
            Rating <span className="font-normal normal-case text-ink/70">(optional)</span>
          </label>
          <input
            id={`hiit-single-rating-${editionId}`}
            name="rating"
            type="number"
            min={500}
            max={4000}
            step={100}
            value={rating}
            onChange={(e) => setRating(e.target.value)}
            placeholder="1200"
            className="field mt-1 w-full"
          />
        </div>
      </div>

      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-expanded={showAdvanced}
          onClick={() => setShowAdvanced((v) => !v)}
          className="cursor-pointer text-xs font-semibold text-acm-dark hover:underline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
        >
          {showAdvanced ? "▾ Hide optional topic, hints, editorial & overrides" : "▸ Add topic, hints, editorial & Gym/time options now"}
        </button>
      </div>

      {showAdvanced && (
        <Inset tone="neutral" className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label block" htmlFor={`hiit-single-topic-${editionId}`}>Topic</label>
              <input id={`hiit-single-topic-${editionId}`} name="topic" maxLength={40} placeholder="greedy, dp, graphs…" className="field mt-1 w-full" />
            </div>
            <div>
              <label className="label block" htmlFor={`hiit-single-time-${editionId}`}>
                Unlock time override <span className="font-normal normal-case text-ink/70">(Amman HH:MM)</span>
              </label>
              <input id={`hiit-single-time-${editionId}`} name="unlockTimeOverride" type="time" className="field mt-1 w-full" />
            </div>
          </div>
          <div>
            <label className="label block" htmlFor={`hiit-single-note-${editionId}`}>Teaser note</label>
            <input id={`hiit-single-note-${editionId}`} name="note" maxLength={500} placeholder="A clean warm-up to start the week" className="field mt-1 w-full" />
          </div>
          <div>
            <label className="label block" htmlFor={`hiit-single-hints-${editionId}`}>
              Progressive hints <span className="font-normal normal-case text-ink/70">(separate with --- or blank line)</span>
            </label>
            <textarea id={`hiit-single-hints-${editionId}`} name="hints" rows={3} placeholder={"Hint 1: sort first.\n---\nHint 2: two pointers."} className="field mt-1 font-mono text-sm" />
          </div>
          <div>
            <label className="label block" htmlFor={`hiit-single-ed-${editionId}`}>Next-day editorial (Markdown)</label>
            <textarea id={`hiit-single-ed-${editionId}`} name="editorial" rows={4} placeholder="## Idea..." className="field mt-1 font-mono text-sm" />
          </div>
          <label className="flex items-center gap-2 text-xs text-ink/85">
            <input type="checkbox" name="allowManualCheck" className="shrink-0" /> Allow manual solved checkmark (for 3rd-party private Gyms without club API access)
          </label>
        </Inset>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        <SubmitButton pending={pending}>+ ADD QUESTION</SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}

function BulkPasteForm({
  editionId,
  targetDayNumber,
  openSlotNumbers,
  onDraftChange,
  onPendingChange,
  onSuccess,
}: {
  editionId: string;
  targetDayNumber: number | null;
  openSlotNumbers: number[];
  onDraftChange?: (hasDraft: boolean) => void;
  onPendingChange: (p: boolean) => void;
  onSuccess: (msg: string) => void;
}) {
  const storageKey = hiitDraftStorageKey(editionId);
  const [state, action, pending] = useActionState<HiitState, FormData>(addHiitDays, undefined);
  const [text, setText] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    try {
      return window.localStorage.getItem(storageKey) ?? "";
    } catch {
      return "";
    }
  });
  const [slot, setSlot] = useState<string>(targetDayNumber ? String(targetDayNumber) : "");
  const handledOkRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    onPendingChange(pending);
    return () => onPendingChange(false);
  }, [pending, onPendingChange]);

  const updateText = (val: string) => {
    setText(val);
    try {
      if (val.trim()) window.localStorage.setItem(storageKey, val);
      else window.localStorage.removeItem(storageKey);
    } catch {
      // Ignore private-mode storage quota errors.
    }
    onDraftChange?.(Boolean(val.trim()));
  };

  useEffect(() => {
    if (state?.ok && handledOkRef.current !== state.ok) {
      handledOkRef.current = state.ok;
      const okMsg = state.ok;
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // Ignore storage errors.
      }
      const t = setTimeout(() => {
        setText("");
        onDraftChange?.(false);
        onSuccess(okMsg);
      }, 250);
      return () => clearTimeout(t);
    }
  }, [state, storageKey, onDraftChange, onSuccess]);

  const preview = useMemo(() => {
    if (!text.trim()) return null;
    return parseProblemsBulk(text, "homework");
  }, [text]);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(() => action(form));
  };

  return (
    <form onSubmit={onSubmit} className="space-y-3.5">
      <input type="hidden" name="editionId" value={editionId} />
      <input type="hidden" name="mode" value="bulk" />

      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="label block" htmlFor={`hiit-bulk-${editionId}`}>
          Paste one question per line <span className="font-normal normal-case text-ink/70">(ID like 1950C, CF/Gym/Group URL, or Title | URL)</span>
        </label>
        <div className="flex items-center gap-2">
          {text.trim() && (
            <>
              <Badge tone="success">Draft auto-saved</Badge>
              <Button type="button" variant="ghost" size="sm" onClick={() => updateText("")}>
                Clear
              </Button>
            </>
          )}
        </div>
      </div>

      <textarea
        id={`hiit-bulk-${editionId}`}
        name="links"
        rows={6}
        required
        value={text}
        onChange={(e) => updateText(e.target.value)}
        placeholder={
          "1950C\nhttps://codeforces.com/gym/104000/problem/B\nDay 3 Warmup | https://codeforces.com/group/abc/contest/500001/problem/A"
        }
        className="field font-mono text-sm"
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-ink/75">
          <label htmlFor={`hiit-bulk-slot-${editionId}`} className="font-semibold">Start filling from:</label>
          <select
            id={`hiit-bulk-slot-${editionId}`}
            name="targetDayNumber"
            value={slot}
            onChange={(e) => setSlot(e.target.value)}
            className="field w-auto py-1 text-xs"
          >
            <option value="">First open slot</option>
            {openSlotNumbers.map((n) => (
              <option key={n} value={n}>
                Day {n}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-ink/70">Draft stays saved if you close this window or switch tabs.</p>
      </div>

      {/* Live parsed preview */}
      {preview && "error" in preview && (
        <Inset tone="danger" className="text-xs font-medium">
          {preview.error}
        </Inset>
      )}
      {preview && "problems" in preview && (
        <div className="max-h-44 overflow-y-auto border-2 border-line-soft bg-panel">
          <div className="border-b border-line/15 px-3 py-1.5 text-xs font-semibold text-ink/75">
            Preview ({preview.problems.length} question{preview.problems.length === 1 ? "" : "s"} ready)
          </div>
          <ul className="divide-y divide-line/10 text-xs">
            {preview.problems.map((p, idx) => (
              <li key={`${p.url}-${idx}`} className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span className="flex min-w-0 items-center gap-2">
                  <Badge tone={KIND_BADGE[p.kind].tone}>{KIND_BADGE[p.kind].label}</Badge>
                  <span className="truncate font-medium text-title">{p.customTitle || p.fallbackTitle}</span>
                </span>
                <span className="shrink-0 font-mono text-ink/65">{p.problemKey ?? "external"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="submit" variant="primary" disabled={pending || Boolean(preview && "error" in preview)}>
          {pending
            ? "Adding…"
            : preview && "problems" in preview
              ? `+ Add ${preview.problems.length} Question${preview.problems.length === 1 ? "" : "s"}`
              : "+ Add Questions"}
        </Button>
      </div>
      <FormResult state={state} />
    </form>
  );
}
