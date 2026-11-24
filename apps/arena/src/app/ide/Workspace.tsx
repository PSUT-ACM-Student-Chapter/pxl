"use client";

import dynamic from "next/dynamic";
import { OutputDiff } from "@/components/OutputDiff";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { downloadName, type Language, LANGUAGES, LIMITS, type RunResult, TEMPLATES } from "@/lib/ide";
import { type Diagnostic, parseDiagnostics } from "@/lib/ide-diagnostics";
import { bookmarklet, IMPORT_MARK, isCodeforces, parseSamples, readSamplesMessage, SAMPLES_HASH } from "@/lib/ide-samples";
import { saveFileAction, shareAction, shareSamplesAction } from "./actions";
import type { Jump } from "./Editor";
import { IdeTimer } from "./IdeTimer";
import { ThemeToggle } from "@/components/nav/ThemeToggle";

const Editor = dynamic(() => import("./Editor").then((m) => m.Editor), { ssr: false });

type Test = { input: string; expected: string };
type File = { id: string; title: string; language: Language; code: string; stdin: string; tests: Test[]; problemKey: string | null; shareToken: string | null };

const VERDICT: Record<string, { label: string; color: string }> = {
  ok: { label: "RAN", color: "bg-sky" },
  accepted: { label: "✔ PASSED", color: "bg-phosphor" },
  "wrong-answer": { label: "✖ WRONG ANSWER", color: "bg-signal text-white" },
  "runtime-error": { label: "RUNTIME ERROR", color: "bg-signal text-white" },
  "time-limit": { label: `TIME LIMIT (${LIMITS.runSeconds}s)`, color: "bg-amber" },
  "compile-error": { label: "COMPILE ERROR", color: "bg-signal text-white" },
};

function problemUrl(key: string) {
  const [c, i] = key.split("-");
  return `https://codeforces.com/problemset/problem/${c}/${i}`;
}

/** The PXL IDE: editor, input, output and sample tests for one file, saved as you type. */
export function Workspace({ file, theme }: { file: File; theme: "system" | "light" | "dark" }) {
  const [title, setTitle] = useState(file.title);
  const [language, setLanguage] = useState<Language>(file.language);
  const [code, setCode] = useState(file.code);
  const [stdin, setStdin] = useState(file.stdin);
  const [tests, setTests] = useState<Test[]>(file.tests);
  const [saved, setSaved] = useState<"saved" | "saving" | "unsaved" | "error">("saved");
  const [running, setRunning] = useState<"run" | "tests" | null>(null);
  const [result, setResult] = useState<{ mode: "run" | "tests"; language: Language; data: RunResult } | null>(null);
  const [jump, setJump] = useState<Jump | null>(null);
  // The right column: run (input and output) or tests.
  const [pane, setPane] = useState<"run" | "tests">("run");
  // "2/3" on the Tests tab after a test run (green when all pass).
  const testsBadge = (() => {
    if (result?.mode !== "tests" || !result.data.ok) return tests.length ? { text: String(tests.length), tone: "neutral" as const } : null;
    const passed = result.data.runs.filter((r) => r.verdict === "accepted").length;
    return { text: `${passed}/${result.data.runs.length}`, tone: passed === result.data.runs.length ? ("ok" as const) : ("bad" as const) };
  })();
  const diagnostics = useMemo(() => (result ? parseDiagnostics(result.language, result.data) : []), [result]);
  const goTo = (d: Diagnostic) => setJump((j) => ({ line: d.line, col: d.col, n: (j?.n ?? 0) + 1 }));
  const [share, setShare] = useState(file.shareToken);
  const first = useRef(true);
  const dirtyRef = useRef(false);
  const draftKey = `pxl:ide:draft:${file.id}`;
  const latestRef = useRef({ title, language, code, stdin, tests });

  const flushSave = useCallback(async () => {
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    setSaved("saving");
    const snap = latestRef.current;
    const r = await saveFileAction(file.id, snap).catch(() => ({ ok: false as const }));
    if (r.ok) {
      try {
        localStorage.removeItem(draftKey);
      } catch {
        // storage unavailable
      }
      setSaved("saved");
    } else {
      dirtyRef.current = true;
      setSaved("error");
    }
  }, [file.id, draftKey]);

  // Restore any unsaved local draft left behind by a closed tab or offline edit.
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const raw = localStorage.getItem(draftKey);
        if (!raw) return;
        const d = JSON.parse(raw) as Partial<typeof latestRef.current>;
        if (typeof d.code === "string") setCode(d.code);
        if (typeof d.title === "string") setTitle(d.title);
        if (typeof d.stdin === "string") setStdin(d.stdin);
        if (Array.isArray(d.tests)) setTests(d.tests);
        if (d.language === "cpp" || d.language === "java" || d.language === "python") setLanguage(d.language);
      } catch {
        // ignore corrupt draft
      }
    }, 0);
    return () => clearTimeout(t);
  }, [draftKey]);

  // Save immediately to localStorage, and debounce server persistence to 8 s (~80% fewer DB writes).
  useEffect(() => {
    latestRef.current = { title, language, code, stdin, tests };
    if (first.current) {
      first.current = false;
      return;
    }
    dirtyRef.current = true;
    setSaved("unsaved");
    try {
      localStorage.setItem(draftKey, JSON.stringify({ title, language, code, stdin, tests }));
    } catch {
      // storage quota / private mode
    }
    const t = setTimeout(() => {
      void flushSave();
    }, 8000);
    return () => clearTimeout(t);
  }, [draftKey, title, language, code, stdin, tests, flushSave]);

  // Flush unsaved edits to the server when leaving or hiding the tab.
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) void flushSave();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [flushSave]);

  const switchLanguage = (next: Language) => {
    // Swap in the new language's starter code only if this file still has the old starter code.
    if (code.trim() === TEMPLATES[language].trim() || !code.trim()) setCode(TEMPLATES[next]);
    setLanguage(next);
  };

  const run = useCallback(
    async (mode: "run" | "tests") => {
      if (running) return;
      // Every test is sent (even half-filled ones), so results line up with the tests by position.
      const inputs = mode === "run" ? [{ input: stdin }] : tests.map((t) => ({ input: t.input, expected: t.expected }));
      if (!inputs.length) return;
      void flushSave();
      setRunning(mode);
      setPane(mode);
      try {
        const res = await fetch("/api/ide/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ language, code, inputs }) });
        const data = (await res.json().catch(() => ({ ok: false, error: "The runner didn't answer. Try again." }))) as RunResult;
        setResult({ mode, language, data });
      } catch {
        setResult({ mode, language, data: { ok: false, error: "Couldn't reach the runner. Check your connection." } });
      } finally {
        setRunning(null);
      }
    },
    [running, stdin, tests, language, code, flushSave],
  );

  // Save the code as a .cpp / .java / .py file on the member's computer.
  const download = () => {
    const url = URL.createObjectURL(new Blob([code], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName(title, language, code);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const toggleShare = async () => setShare(await shareAction(file.id, !share));
  const shareUrl = share ? `${process.env.NEXT_PUBLIC_APP_URL ?? "https://arena.psutacm.com"}/ide/s/${share}` : null;

  return (
    // The IDE always takes the whole screen (globals.css hides the site's top bar, footer and tabs around it).
    <div className="ide-workspace flex min-h-[calc(100dvh-1.5rem)] flex-col gap-3 lg:h-[calc(100dvh-1.5rem)] lg:min-h-0">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b-2 border-line/30 pb-3">
        {/* The file: where you are and what you're writing. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <Link href="/" className="grid h-9 w-9 shrink-0 rotate-45 place-items-center border-2 border-line bg-acm" aria-label="Back to the PXL Arena">
            <span className="-rotate-45 font-pixel text-[7px] text-white">acm</span>
          </Link>
          <label className="sr-only" htmlFor="ide-title">
            File name
          </label>
          <input
            id="ide-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={80}
            className="field !w-auto min-w-40 max-w-md !border-transparent !bg-transparent !px-1 !py-1 text-base font-semibold !shadow-none [field-sizing:content] hover:!border-line/30 focus:!border-line"
          />
          <label className="sr-only" htmlFor="ide-lang">
            Language
          </label>
          <select id="ide-lang" value={language} onChange={(e) => switchLanguage(e.target.value as Language)} className="field !w-auto !py-1.5 text-sm">
            {Object.entries(LANGUAGES).map(([id, l]) => (
              <option key={id} value={id}>
                {l.label}
              </option>
            ))}
          </select>
          <span aria-live="polite" className="text-sm text-ink/70">
            {saved === "saved" ? "✓ saved" : saved === "saving" ? "saving…" : saved === "error" ? "⚠ not saved" : "…"}
          </span>
        </div>
        {/* What you do with it. */}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => run("run")} disabled={Boolean(running)} className="btn !px-5 !py-2.5" aria-busy={running === "run"} title="Ctrl/⌘ + Enter">
            {running === "run" ? "RUNNING…" : "▶ RUN"}
          </button>
          <button
            type="button"
            onClick={() => run("tests")}
            disabled={Boolean(running) || tests.length === 0}
            className="btn btn-ghost !px-5 !py-2.5"
            aria-busy={running === "tests"}
          >
            {running === "tests" ? "TESTING…" : "✔ TESTS"}
          </button>
          <IdeTimer fileId={file.id} className="chip tabular-nums" />
          <span aria-hidden className="mx-1 hidden h-7 border-l-2 border-line/30 sm:block" />
          {file.problemKey && (
            <a href={problemUrl(file.problemKey)} target="_blank" rel="noreferrer" className="chip" title="Open the problem on Codeforces">
              {file.problemKey.replace("-", "")} ↗
            </a>
          )}
          <details className="relative">
            <summary className="chip">FILE ▾</summary>
            <div className="absolute right-0 z-30 mt-2 w-56 border-2 border-line bg-panel py-1 shadow-[4px_4px_0_0_var(--color-shadow)]">
              <button type="button" onClick={download} className="block w-full px-3 py-2 text-left text-sm hover:bg-sky/60">
                ⇩ Download {downloadName(title, language, code)}
              </button>
              <button type="button" onClick={toggleShare} className="block w-full px-3 py-2 text-left text-sm hover:bg-sky/60">
                {share ? "✕ Stop sharing" : "🔗 Share a read-only link"}
              </button>
              <Link href="/ide" className="block px-3 py-2 text-sm hover:bg-sky/60">
                ☰ My files
              </Link>
            </div>
          </details>
          <ThemeToggle initial={theme} />
        </div>
      </header>
      {shareUrl && (
        <p className="flex flex-wrap items-center gap-2 border-2 border-line bg-sky px-3 py-2 text-sm">
          Anyone with this link can read and copy this file:
          <code className="break-all bg-surface px-1">{shareUrl}</code>
          <button type="button" className="chip" onClick={() => navigator.clipboard?.writeText(shareUrl)}>
            COPY
          </button>
        </p>
      )}

      <div className="grid min-h-0 flex-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(24rem,36rem)]">
        <div className="flex min-h-[60dvh] flex-col gap-2 lg:min-h-0">
          <div className="min-h-0 flex-1">
            <Editor
              value={code}
              language={language}
              onChange={setCode}
              onRun={() => run("run")}
              label="Code"
              diagnostics={diagnostics}
              jump={jump}
            />
          </div>
          <div className="flex min-h-9 flex-wrap items-center gap-2">
            <p className="text-xs text-ink/70">
              <kbd>Ctrl/⌘+Enter</kbd> run · <kbd>Tab</kbd> indent · <kbd>Esc</kbd> then <kbd>Tab</kbd> to leave
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-4 lg:min-h-0">
          <div role="tablist" aria-label="Side panel" className="flex border-b-2 border-line/30">
            {(
              [
                ["run", "▶ Run", null],
                ["tests", "✔ Tests", testsBadge],
              ] as const
            ).map(([id, label, badge]) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`tab-${id}`}
                aria-selected={pane === id}
                aria-controls={`panel-${id}`}
                onClick={() => setPane(id)}
                className={`-mb-0.5 flex flex-1 items-center justify-center gap-2 border-b-[3px] px-2 py-2.5 text-sm font-semibold whitespace-nowrap ${
                  pane === id ? "border-acm text-title" : "border-transparent text-ink/70 hover:text-ink"
                }`}
              >
                {label}
                {badge && (
                  <span className={`px-1.5 text-xs ${badge.tone === "ok" ? "bg-phosphor text-ink" : badge.tone === "bad" ? "bg-signal text-white" : "bg-ink/10"}`}>
                    {badge.text}
                  </span>
                )}
              </button>
            ))}
          </div>
          <div id="panel-run" role="tabpanel" aria-labelledby="tab-run" hidden={pane !== "run"} className="space-y-5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-2">
            <div>
              <label htmlFor="ide-stdin" className="text-sm font-semibold">
                Input
              </label>
              <p className="text-xs text-ink/70">What your program reads when you press ▶ Run.</p>
              <textarea id="ide-stdin" value={stdin} onChange={(e) => setStdin(e.target.value)} rows={4} spellCheck={false} className="field mt-2 font-mono text-sm" />
            </div>
            <Output
              result={result?.mode === "run" ? result : null}
              diagnostics={result?.mode === "run" ? diagnostics : []}
              onPick={goTo}
            />
          </div>
          <div id="panel-tests" role="tabpanel" aria-labelledby="tab-tests" hidden={pane !== "tests"} className="space-y-5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-2">
            {result?.mode === "tests" && <Output result={result} diagnostics={diagnostics} onPick={goTo} />}
            <Tests
              fileId={file.id}
              problemKey={file.problemKey}
              tests={tests}
              setTests={setTests}
              onImported={() => setPane("tests")}
              results={result?.mode === "tests" && result.data.ok ? result.data.runs : null}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function Output({
  result,
  diagnostics,
  onPick,
}: {
  result: { mode: "run" | "tests"; data: RunResult } | null;
  diagnostics: Diagnostic[];
  onPick: (d: Diagnostic) => void;
}) {
  if (!result) return <p className="border-2 border-dashed border-line/30 px-4 py-6 text-center text-sm text-ink/70">Press ▶ Run and the output shows up here.</p>;
  const d = result.data;
  if (!d.ok) return <p role="alert" className="border-2 border-line bg-signal px-4 py-3 text-sm text-white">{d.error}</p>;
  const first = d.runs[0];
  const v = VERDICT[first.verdict];
  return (
    <div className="space-y-4" aria-live="polite">
      {result.mode === "run" ? (
        <>
          <p className="flex flex-wrap items-center gap-3">
            <span className={`border-2 border-line px-2 py-0.5 text-sm font-semibold ${v.color}`}>{v.label}</span>
            {first.verdict !== "compile-error" && (
              <span className="text-sm text-ink/70">
                {first.ms} ms · exit code {first.exitCode}
              </span>
            )}
          </p>
          <Problems list={diagnostics} onPick={onPick} />
          {d.compile && <Pane title="Compiler" text={d.compile} />}
          {first.verdict !== "compile-error" && <Pane title={`Output${first.truncated ? " (cut)" : ""}`} text={first.stdout || "(nothing printed)"} />}
          {first.stderr && <Pane title="Errors (stderr)" text={first.stderr} />}
        </>
      ) : (
        <>
          <p className={`border-2 border-line px-4 py-2 text-sm font-semibold ${d.runs.every((r) => r.verdict === "accepted") ? "bg-phosphor text-ink" : "bg-sky/60"}`}>
            {d.runs.filter((r) => r.verdict === "accepted").length} of {d.runs.length} tests passed
            {d.runs.every((r) => r.verdict === "accepted") ? " 🎉 now submit it on Codeforces!" : ""}
          </p>
          <Problems list={diagnostics} onPick={onPick} />
          {d.compile && <Pane title="Compiler" text={d.compile} />}
        </>
      )}
    </div>
  );
}

/** The PXL ⇩ bookmark, to drag to the bookmarks bar (React won't render a javascript: link, so it's set directly). */
function Bookmark() {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => ref.current?.setAttribute("href", bookmarklet(window.location.origin)), []);
  return (
    <a
      ref={ref}
      href="#"
      onClick={(e) => e.preventDefault()}
      draggable
      title="Drag me to your bookmarks bar"
      className="chip cursor-grab"
    >
      PXL ⇩
    </a>
  );
}

/**
 * Codeforces blocks automated fetches, so the member's own browser reads the
 * samples, like cph's Competitive Companion: the PXL ⇩ bookmark on the problem
 * page sends them straight back here. Pasting the copied page still works.
 */
function ImportSamples({ problemKey, onImport }: { problemKey: string | null; onImport: (tests: Test[]) => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    const found = parseSamples({ html: e.clipboardData.getData("text/html"), text: e.clipboardData.getData("text/plain") });
    if (found.length) onImport(found);
    else setMessage("No sample tests found in that. Copy the whole problem page (Ctrl/⌘ + A first), then paste again.");
  };
  return (
    <div className="space-y-3 border-2 border-line bg-sky/40 p-3 text-sm">
      <p>
        {problemKey ? "The problem opened in a new tab: click" : "Open the problem on Codeforces and click"} your <strong>PXL ⇩</strong> bookmark there. The samples land here
        {problemKey ? ", and everyone who opens this problem in PXL IDE gets them too" : ""}.
      </p>
      <p className="flex flex-wrap items-center gap-2 text-xs text-ink/80">
        No bookmark yet? Drag this to your bookmarks bar once: <Bookmark />
      </p>
      <details className="text-xs">
        <summary className="cursor-pointer font-semibold">Or paste the page instead</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>
            {problemKey ? (
              <a href={problemUrl(problemKey)} target="_blank" rel="noreferrer" className="font-semibold underline">
                Open the problem on Codeforces ↗
              </a>
            ) : (
              "Open the problem on Codeforces."
            )}
          </li>
          <li>
            Press <kbd>Ctrl/⌘ + A</kbd>, then <kbd>Ctrl/⌘ + C</kbd> to copy the whole page.
          </li>
          <li>
            Come back, click the box below and press <kbd>Ctrl/⌘ + V</kbd>.
          </li>
        </ol>
        <label htmlFor="ide-import" className="sr-only">
          Paste the problem page here
        </label>
        <textarea id="ide-import" onPaste={onPaste} rows={2} value="" onChange={() => {}} placeholder="Paste the problem page here" className="field mt-2 font-mono text-xs" />
      </details>
      {message && (
        <p role="alert" className="font-semibold text-signal">
          {message}
        </p>
      )}
    </div>
  );
}

/** The errors and warnings found in the last run; each one jumps to its line in the editor. */
function Problems({ list, onPick }: { list: Diagnostic[]; onPick: (d: Diagnostic) => void }) {
  if (!list.length) return null;
  const errors = list.filter((d) => d.severity === "error").length;
  return (
    <div>
      <p className="text-sm font-semibold">
        Problems: {errors} error{errors === 1 ? "" : "s"}, {list.length - errors} warning{list.length - errors === 1 ? "" : "s"}
      </p>
      <ul className="mt-1.5 max-h-56 space-y-1.5 overflow-auto">
        {list.map((d, i) => (
          <li key={i} className="flex items-stretch gap-1">
            <button
              type="button"
              onClick={() => onPick(d)}
              className={`min-w-0 flex-1 border-2 px-3 py-1.5 text-left font-mono text-sm hover:bg-surface ${d.severity === "error" ? "border-signal bg-signal/10" : "border-amber bg-amber/15"}`}
            >
              <span className="font-bold">
                {d.severity === "error" ? "✖" : "⚠"} line {d.line}
                {d.col ? `:${d.col}` : ""}
              </span>{" "}
              {d.message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Pane({ title, text }: { title: string; text: string }) {
  return (
    <div>
      <p className="text-sm font-semibold">{title}</p>
      <pre className="mt-1.5 max-h-72 overflow-auto border-2 border-line bg-crt p-3 font-mono text-sm leading-relaxed whitespace-pre-wrap text-phosphor">{text}</pre>
    </div>
  );
}

function Tests({
  fileId,
  problemKey,
  tests,
  setTests,
  onImported,
  results,
}: {
  fileId: string;
  problemKey: string | null;
  tests: Test[];
  setTests: (t: Test[]) => void;
  onImported: () => void;
  results: (RunResult & { ok: true })["runs"] | null;
}) {
  const update = (n: number, patch: Partial<Test>) => setTests(tests.map((t, i) => (i === n ? { ...t, ...patch } : t)));
  const [importing, setImporting] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // Samples from the PXL ⇩ bookmark: a message from the Codeforces tab this
  // file opened, or the fragment /ide/open brought along.
  const take = useCallback(
    (data: unknown) => {
      const msg = readSamplesMessage(data);
      if (!msg) return;
      if (problemKey && msg.problemKey !== problemKey) {
        setNote(`Those samples are for ${msg.problemKey?.replace("-", "") ?? "another page"}, but this file is for ${problemKey.replace("-", "")}. Nothing changed.`);
        return;
      }
      if (!msg.tests.length) return setNote("No sample tests came through. Try the bookmark again on the problem page.");
      setTests(msg.tests);
      setImporting(false);
      setNote(`⇩ Imported ${msg.tests.length} sample test${msg.tests.length === 1 ? "" : "s"}.`);
      onImported();
      if (problemKey) shareSamplesAction(fileId, msg.tests).catch(() => {});
    },
    [fileId, problemKey, setTests, onImported],
  );
  useEffect(() => {
    const onMessage = (e: MessageEvent) => isCodeforces(e.origin) && take(e.data);
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [take]);
  useEffect(() => {
    // After mount (not during the effect), and only once: the fragment is cleared as it's read.
    const t = setTimeout(() => {
      const { hash, pathname, search } = window.location;
      if (!hash.startsWith(SAMPLES_HASH)) return;
      history.replaceState(null, "", pathname + search);
      try {
        take(JSON.parse(decodeURIComponent(hash.slice(SAMPLES_HASH.length))));
      } catch {
        setNote("Those samples didn't come through. Try the bookmark again.");
      }
    });
    return () => clearTimeout(t);
  }, [take]);
  const startImport = () => {
    setNote(null);
    // Keep window.opener (no noopener) so the bookmark can answer this tab.
    if (!importing && problemKey) window.open(problemUrl(problemKey) + IMPORT_MARK, "_blank");
    setImporting(!importing);
  };
  return (
    <section aria-labelledby="ide-tests" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="ide-tests" className="text-sm font-semibold">
          Sample tests
        </h2>
        <span className="ml-auto flex flex-wrap gap-2">
          <button type="button" onClick={startImport} aria-expanded={importing} className="chip">
            ⇩ IMPORT {problemKey ? "FROM CODEFORCES" : "SAMPLES"}
          </button>
          <button type="button" disabled={tests.length >= LIMITS.tests} onClick={() => setTests([...tests, { input: "", expected: "" }])} className="chip">
            + ADD
          </button>
        </span>
      </div>
      {importing && (
        <ImportSamples
          problemKey={problemKey}
          onImport={(found) => {
            setTests(found);
            setImporting(false);
            if (problemKey) shareSamplesAction(fileId, found).catch(() => {});
          }}
        />
      )}
      {note && (
        <p role="status" className="text-sm font-semibold">
          {note}
        </p>
      )}
      {tests.length === 0 && (
        <p className="border-2 border-dashed border-line/30 px-4 py-6 text-center text-sm text-ink/70">No tests yet. Press ⇩ Import to grab the problem&apos;s samples.</p>
      )}
      <ol className="space-y-2">
        {tests.map((t, n) => {
          const r = results?.[n];
          const v = r ? VERDICT[r.verdict] : null;
          const failing = Boolean(r && r.verdict !== "accepted");
          const empty = !t.input.trim() && !t.expected.trim();
          return (
            <li key={n}>
              {/* Folded to one line; failing (and still empty) tests open so you can see why. */}
              <details open={failing || empty} className="group border-2 border-line/40 bg-surface open:border-line">
                <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2.5 [&::-webkit-details-marker]:hidden">
                  <span aria-hidden className="text-xs text-ink/60 transition-transform group-open:rotate-90 motion-reduce:transition-none">
                    ▶
                  </span>
                  <span className="text-sm font-semibold">Test {n + 1}</span>
                  {v ? (
                    <span className={`px-1.5 py-0.5 text-xs font-semibold ${v.color}`}>{v.label}</span>
                  ) : (
                    <span className="text-xs text-ink/60">not run yet</span>
                  )}
                  {r && r.verdict !== "compile-error" && <span className="text-xs text-ink/60">{r.ms} ms</span>}
                  {!empty && <span className="ml-auto hidden max-w-[40%] truncate font-mono text-xs text-ink/60 sm:block">{t.input.split("\n")[0]}</span>}
                </summary>
                <div className="space-y-3 border-t-2 border-line/20 p-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor={`t-in-${n}`} className="text-xs font-semibold">
                        Input
                      </label>
                      <textarea id={`t-in-${n}`} value={t.input} onChange={(e) => update(n, { input: e.target.value })} rows={4} spellCheck={false} className="field mt-1 font-mono text-sm" />
                    </div>
                    <div>
                      <label htmlFor={`t-ex-${n}`} className="text-xs font-semibold">
                        Expected output
                      </label>
                      <textarea id={`t-ex-${n}`} value={t.expected} onChange={(e) => update(n, { expected: e.target.value })} rows={4} spellCheck={false} className="field mt-1 font-mono text-sm" />
                    </div>
                  </div>
                  {r?.verdict === "wrong-answer" && <OutputDiff expected={t.expected} got={r.stdout} />}
                  {r && (
                    <div>
                      <p className="text-xs font-semibold">Your output</p>
                      <pre
                        className={`mt-1 max-h-32 min-h-10 overflow-auto border-2 p-2 font-mono text-sm whitespace-pre-wrap ${r.verdict === "accepted" ? "border-phosphor bg-phosphor/10" : "border-signal bg-signal/5"}`}
                      >
                        {r.stdout || r.stderr || "(nothing printed)"}
                      </pre>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => setTests(tests.filter((_, i) => i !== n))} className="chip chip-danger ml-auto">
                      REMOVE TEST
                    </button>
                  </div>
                </div>
              </details>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
