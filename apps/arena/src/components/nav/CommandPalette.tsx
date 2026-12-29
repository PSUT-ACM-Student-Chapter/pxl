"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { matchPages, type SearchEntry } from "@/lib/nav";
import { matchesBoSecretQuery, PANDA_SUMMON_EVENT } from "@/lib/panda";

// Ctrl/⌘+K (or the search button): jump to any page or tab you can open
// (lib/nav.ts), member or problem by typing. Arrow keys move, Enter opens, Escape closes.

type Result = { href: string; label: string; hint: string; group: string; external?: boolean };
type DirectoryEntry = { handle: string; name: string; rating: number | null; batch: number | null };
type Found = { members: { handle: string; rating: number | null }[]; problems: { key: string; name: string; rating: number | null }[] };

const cfProblemHref = (key: string) => {
  const [contest, index] = key.split("-");
  return Number(contest) >= 100000
    ? `https://codeforces.com/gym/${contest}/problem/${index}`
    : `https://codeforces.com/problemset/problem/${contest}/${index}`;
};

const DIR_KEY = "pxl:directory:v1";
const DIR_TTL_MS = 5 * 60_000;

export function CommandPalette({ pages }: { pages: SearchEntry[] }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [directory, setDirectory] = useState<DirectoryEntry[] | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [active, setActive] = useState(0);

  const loadDirectory = () => {
    if (directory) return;
    try {
      const raw = localStorage.getItem(DIR_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { at: number; rows: DirectoryEntry[] };
        if (Date.now() - parsed.at < DIR_TTL_MS && Array.isArray(parsed.rows)) {
          setDirectory(parsed.rows);
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    fetch("/api/directory")
      .then((r) => (r.ok ? r.json() : null))
      .then((rows: DirectoryEntry[] | null) => {
        if (!rows) return;
        setDirectory(rows);
        try {
          localStorage.setItem(DIR_KEY, JSON.stringify({ at: Date.now(), rows }));
        } catch {
          // ignore storage quota
        }
      })
      .catch(() => {});
  };

  const open = () => {
    dialog.current?.showModal();
    input.current?.select();
    loadDirectory();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (dialog.current?.open) dialog.current.close();
        else open();
      }
    };
    const onOpen = () => open();
    document.addEventListener("keydown", onKey);
    document.addEventListener("pxl:search", onOpen);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pxl:search", onOpen);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directory]);

  // Ask the server for problems & IDE files once typing pauses (members are filtered locally).
  useEffect(() => {
    if (q.trim().length < 2) return;
    const ctl = new AbortController();
    const membersParam = directory ? "&members=0" : "";
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q)}${membersParam}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((d: Found) => setFound(d))
        .catch(() => {});
    }, 350);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, directory]);

  const results = useMemo<Result[]>(() => {
    const raw = q.trim();
    const term = raw.toLowerCase();
    const pageHits = !term
      ? pages
          .filter((p) => !p.external)
          .slice(0, 7)
          .map((p) => ({ ...p, group: "Pages" }))
      : matchPages(pages, term)
          .filter((p) => !p.external)
          .map((p) => ({ ...p, group: "Pages" }));
    const appHits = (!term ? pages.filter((p) => p.external) : matchPages(pages, term).filter((p) => p.external)).map(
      (p) => ({ ...p, group: "Apps & Portals" }),
    );
    const combinedPages = [...pageHits, ...appHits];
    if (term.length < 2) return combinedPages;
    const memberHits = directory
      ? directory
          .filter((m) => m.handle.toLowerCase().includes(term) || m.name.toLowerCase().includes(term))
          .sort((a, b) => a.handle.length - b.handle.length || (b.rating ?? -1) - (a.rating ?? -1))
          .slice(0, 6)
      : (found?.members ?? []);
    const cfHandle = raw.replace(/^@/, "");
    const cfOk = /^[A-Za-z0-9_.-]{3,24}$/.test(cfHandle);
    const exactMember = memberHits.some((m) => m.handle.toLowerCase() === cfHandle.toLowerCase());
    const boHit: Result[] = matchesBoSecretQuery(term)
      ? [{ href: "#bo", label: "🐼 Bo · ICPC 2018 Beijing", hint: "Secret friend · say hi", group: "???" }]
      : [];
    return [
      ...boHit,
      ...combinedPages,
      ...memberHits.map((m) => ({ href: `/u/${m.handle}`, label: m.handle, hint: m.rating ? `rating ${m.rating}` : "unrated", group: "Members" })),
      ...(cfOk && !exactMember ? [{ href: `/u/${encodeURIComponent(cfHandle)}`, label: cfHandle, hint: "scout Codeforces handle (live)", group: "Codeforces" }] : []),
      ...(found?.problems ?? []).map((p) => ({ href: cfProblemHref(p.key), label: `${p.key.replace("-", "")} · ${p.name}`, hint: `${p.rating ?? "unrated"} · open on Codeforces ↗`, group: "Problems" })),
    ];
  }, [q, found, pages, directory]);

  const go = (r: Result | undefined) => {
    if (!r) return;
    dialog.current?.close();
    // "#tour" starts PXL's tour instead of opening a page; "#bo" secretly summons Bo.
    if (r.href === "#tour") document.dispatchEvent(new Event("pxl:tour"));
    else if (r.href === "#bo") window.setTimeout(() => document.dispatchEvent(new Event(PANDA_SUMMON_EVENT)), 60);
    else if (r.external || r.href.startsWith("http")) window.open(r.href, "_blank", "noopener,noreferrer");
    else if (r.href.startsWith("/api/")) window.location.assign(r.href);
    else router.push(r.href);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, Math.max(0, results.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(results[active]);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-label="Search the Arena"
      onClose={() => {
        setQ("");
        setActive(0);
      }}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
      className="mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-xl border-[3px] border-line bg-panel p-0 text-ink shadow-[6px_6px_0_0_var(--color-shadow)] backdrop:bg-console/60"
    >
      <div className="flex items-center gap-2 border-b-[3px] border-line px-3">
        <span aria-hidden className="text-lg">
          ⌕
        </span>
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-results"
          aria-activedescendant={results[active] ? `palette-${active}` : undefined}
          aria-label="Search pages, members and problems"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder="Search pages, members, problems…"
          className="min-w-0 flex-1 bg-transparent py-3 font-sans text-base outline-none"
        />
        <kbd className="border border-ink/40 px-1 font-sans text-xs text-ink/70">esc</kbd>
      </div>
      <ul id="palette-results" role="listbox" aria-label="Results" className="max-h-[50vh] overflow-auto py-1">
        {results.length === 0 && <li className="px-3 py-4 font-sans text-sm text-ink/70">No matches. Try a handle, a problem like 1754A, or a page.</li>}
        {results.map((r, i) => (
          <li key={`${r.group}-${r.href}`} role="presentation">
            {(i === 0 || results[i - 1].group !== r.group) && <p className="px-3 pt-2 pb-1 font-sans text-xs font-semibold text-ink/70 uppercase">{r.group}</p>}
            <div
              id={`palette-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseMove={() => setActive(i)}
              onClick={() => go(r)}
              className={`cursor-pointer px-3 py-2 font-sans ${i === active ? "bg-acm text-white" : ""}`}
            >
              <span className="block text-sm font-semibold">{r.label}</span>
              <span className={`block text-xs ${i === active ? "text-white/85" : "text-ink/70"}`}>{r.hint}</span>
            </div>
          </li>
        ))}
      </ul>
    </dialog>
  );
}

/** The search button in the top bar (Ctrl/⌘+K does the same). */
export function SearchButton() {
  return (
    <button
      type="button"
      onClick={() => document.dispatchEvent(new Event("pxl:search"))}
      data-tour="search"
      className="nav-link flex h-9 items-center gap-2 border-2 border-current/40 px-2 font-sans text-sm hover:text-phosphor"
      aria-label="Search (Ctrl or Command + K)"
    >
      <span aria-hidden>⌕</span>
      <span className="hidden xl:inline">Search</span>
      <kbd aria-hidden className="hidden border border-current/40 px-1 text-xs xl:inline">
        ⌘K
      </kbd>
    </button>
  );
}
