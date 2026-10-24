"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { downloadName, type Language, LANGUAGES, LIMITS, type RunResult, TEMPLATES } from "@/lib/ide";
import { type Diagnostic, parseDiagnostics } from "@/lib/ide-diagnostics";
import { parseSamples } from "@/lib/ide-samples";
import { saveFileAction, shareAction, shareSamplesAction } from "./actions";
import { AskPxl, type PxlAsk } from "./AskPxl";
import { Editor, type Jump } from "./Editor";
import { ThemeToggle } from "@/components/nav/ThemeToggle";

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
  // The right column: run (input, output, tests) or Ask PXL.
  const [pane, setPane] = useState<"run" | "pxl">("run");
  const [pxlAsk, setPxlAsk] = useState<PxlAsk | null>(null);
  const [selection, setSelection] = useState("");
  const askPxl = (q: Omit<PxlAsk, "n">) => {
    setPxlAsk((prev) => ({ ...q, n: (prev?.n ?? 0) + 1 }));
    setPane("pxl");
  };
  const diagnostics = useMemo(() => (result ? parseDiagnostics(result.language, result.data) : []), [result]);
  const goTo = (d: Diagnostic) => setJump((j) => ({ line: d.line, col: d.col, n: (j?.n ?? 0) + 1 }));
  const [share, setShare] = useState(file.shareToken);
  const first = useRef(true);

  // Autosave a second after the last change.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSaved("unsaved");
    const t = setTimeout(async () => {
      setSaved("saving");
      const r = await saveFileAction(file.id, { title, language, code, stdin, tests }).catch(() => ({ ok: false as const }));
      setSaved(r.ok ? "saved" : "error");
    }, 1000);
    return () => clearTimeout(t);
  }, [file.id, title, language, code, stdin, tests]);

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
      setRunning(mode);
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
    [running, stdin, tests, language, code],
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
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/" className="grid h-9 w-9 shrink-0 rotate-45 place-items-center border-2 border-line bg-acm" aria-label="Back to the PXL Arena">
          <span className="-rotate-45 font-pixel text-[7px] text-white">acm</span>
        </Link>
        <label className="sr-only" htmlFor="ide-title">
          File name
        </label>
        <input id="ide-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className="field !w-auto min-w-40 flex-1 !py-1.5 font-semibold" />
        <label className="sr-only" htmlFor="ide-lang">
          Language
        </label>
        <select id="ide-lang" value={language} onChange={(e) => switchLanguage(e.target.value as Language)} className="field !w-auto !py-1.5">
          {Object.entries(LANGUAGES).map(([id, l]) => (
            <option key={id} value={id}>
              {l.label}
            </option>
          ))}
        </select>
        <span aria-live="polite" className="w-20 text-sm text-ink/75">
          {saved === "saved" ? "✓ saved" : saved === "saving" ? "saving…" : saved === "error" ? "⚠ not saved" : "…"}
        </span>
        <button type="button" onClick={() => run("run")} disabled={Boolean(running)} className="btn !px-4 !py-2.5" aria-busy={running === "run"} title="Ctrl/⌘ + Enter">
          {running === "run" ? "RUNNING…" : "▶ RUN"}
        </button>
        <button
          type="button"
          onClick={() => run("tests")}
          disabled={Boolean(running) || tests.length === 0}
          className="btn btn-ghost !px-4 !py-2.5"
          aria-busy={running === "tests"}
        >
          {running === "tests" ? "TESTING…" : `✔ TESTS (${tests.length})`}
        </button>
        <span className="flex flex-wrap items-center gap-2 lg:ml-auto">
          {file.problemKey && (
            <a href={problemUrl(file.problemKey)} target="_blank" rel="noreferrer" className="chip">
              {file.problemKey.replace("-", "")} ↗
            </a>
          )}
          <button type="button" onClick={download} className="chip" title={`Save as ${downloadName(title, language, code)}`}>
            ⇩ .{language === "cpp" ? "CPP" : language === "java" ? "JAVA" : "PY"}
          </button>
          <button type="button" onClick={toggleShare} className="chip">
            {share ? "STOP SHARING" : "🔗 SHARE"}
          </button>
          <Link href="/ide" className="chip">
            MY FILES
          </Link>
          <ThemeToggle initial={theme} />
        </span>
      </div>
      {shareUrl && (
        <p className="flex flex-wrap items-center gap-2 border-2 border-line bg-sky px-3 py-2 text-sm">
          Anyone with this link can read and copy this file:
          <code className="break-all bg-surface px-1">{shareUrl}</code>
          <button type="button" className="chip" onClick={() => navigator.clipboard?.writeText(shareUrl)}>
            COPY
          </button>
        </p>
      )}

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(22rem,34rem)]">
        <div className="flex min-h-[60dvh] flex-col gap-1 lg:min-h-0">
          <div className="min-h-0 flex-1">
            <Editor
              value={code}
              language={language}
              onChange={setCode}
              onRun={() => run("run")}
              label="Code"
              diagnostics={diagnostics}
              jump={jump}
              onSelection={setSelection}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-ink/75">Ctrl/⌘ + Enter runs · Tab indents · Esc, then Tab leaves the editor</p>
            <button
              type="button"
              disabled={!selection.trim()}
              onClick={() => askPxl({ mode: "selection", label: "What do these lines do?", selection: selection.slice(0, 30_000) })}
              className="chip ml-auto"
              title={selection.trim() ? "Ask PXL what the highlighted code does" : "Highlight some code first"}
            >
              💬 EXPLAIN SELECTION
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-3 lg:min-h-0">
          <div role="tablist" aria-label="Side panel" className="flex gap-2">
            {(
              [
                ["run", "▶ RUN & TESTS"],
                ["pxl", "💬 ASK PXL"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`tab-${id}`}
                aria-selected={pane === id}
                aria-controls={`panel-${id}`}
                onClick={() => setPane(id)}
                className={`flex-1 border-2 border-line px-3 py-2 text-sm font-semibold ${pane === id ? "bg-navy text-paper" : "bg-panel hover:bg-sky/60"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div id="panel-run" role="tabpanel" aria-labelledby="tab-run" hidden={pane !== "run"} className="space-y-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-1">
            <div>
              <label htmlFor="ide-stdin" className="label block">
                Input (for ▶ RUN)
              </label>
              <textarea id="ide-stdin" value={stdin} onChange={(e) => setStdin(e.target.value)} rows={5} spellCheck={false} className="field mt-1 font-mono text-sm" />
            </div>
            <Output
              result={result}
              diagnostics={diagnostics}
              onPick={goTo}
              onAsk={(d) => askPxl({ mode: "explain", label: `What does this mean? (line ${d.line}: ${d.message})`, diagnostic: { line: d.line, message: d.message } })}
            />
            <Tests
              fileId={file.id}
              problemKey={file.problemKey}
              tests={tests}
              setTests={setTests}
              results={result?.mode === "tests" && result.data.ok ? result.data.runs : null}
              onAsk={(n, t, r) =>
                askPxl({
                  mode: "hint",
                  label: `Why does test ${n + 1} fail?`,
                  test: { input: t.input, expected: t.expected, got: r.stdout, verdict: r.verdict, stderr: r.stderr || undefined },
                })
              }
            />
          </div>
          <div id="panel-pxl" role="tabpanel" aria-labelledby="tab-pxl" hidden={pane !== "pxl"} className="lg:min-h-0 lg:flex-1">
            <AskPxl fileId={file.id} language={language} code={code} request={pxlAsk} />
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
  onAsk,
}: {
  result: { mode: "run" | "tests"; data: RunResult } | null;
  diagnostics: Diagnostic[];
  onPick: (d: Diagnostic) => void;
  onAsk: (d: Diagnostic) => void;
}) {
  if (!result) return <div className="border-[3px] border-dashed border-ink/30 p-3 font-term text-lg text-ink/70">&gt; output appears here</div>;
  const d = result.data;
  if (!d.ok) return <p role="alert" className="border-[3px] border-line bg-signal px-3 py-2 font-term text-lg text-white">{d.error}</p>;
  const first = d.runs[0];
  const v = VERDICT[first.verdict];
  return (
    <div className="space-y-2" aria-live="polite">
      {result.mode === "run" ? (
        <>
          <p className="flex flex-wrap items-center gap-2">
            <span className={`border-2 border-line px-1.5 font-pixel text-[8px] leading-relaxed ${v.color}`}>{v.label}</span>
            {first.verdict !== "compile-error" && <span className="font-term text-base text-ink/75">{first.ms} ms · exit {first.exitCode}</span>}
          </p>
          <Problems list={diagnostics} onPick={onPick} onAsk={onAsk} />
          {d.compile && <Pane title="Compiler" text={d.compile} />}
          {first.verdict !== "compile-error" && <Pane title={`Output${first.truncated ? " (cut)" : ""}`} text={first.stdout || "(nothing printed)"} />}
          {first.stderr && <Pane title="Errors (stderr)" text={first.stderr} />}
        </>
      ) : (
        <>
          <p className="font-pixel text-[9px]">
            {d.runs.filter((r) => r.verdict === "accepted").length}/{d.runs.length} TESTS PASSED
          </p>
          <Problems list={diagnostics} onPick={onPick} onAsk={onAsk} />
          {d.compile && <Pane title="Compiler" text={d.compile} />}
        </>
      )}
    </div>
  );
}

/**
 * Codeforces blocks automated fetches, so the member copies the problem page
 * in their own browser and pastes it here; the samples are read from that.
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
    <div className="space-y-2 border-[3px] border-line bg-sky/40 p-3 text-sm">
      <ol className="list-decimal space-y-1 pl-5">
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
          Come back, click the box below and press <kbd>Ctrl/⌘ + V</kbd>. The samples replace this file&apos;s tests
          {problemKey ? ", and everyone who opens this problem in PXL IDE gets them too" : ""}.
        </li>
      </ol>
      <label htmlFor="ide-import" className="sr-only">
        Paste the problem page here
      </label>
      <textarea id="ide-import" onPaste={onPaste} rows={2} value="" onChange={() => {}} placeholder="Paste the problem page here" className="field font-mono text-xs" />
      {message && (
        <p role="alert" className="font-semibold text-signal">
          {message}
        </p>
      )}
    </div>
  );
}

/** The errors and warnings found in the last run; each one jumps to its line in the editor. */
function Problems({ list, onPick, onAsk }: { list: Diagnostic[]; onPick: (d: Diagnostic) => void; onAsk: (d: Diagnostic) => void }) {
  if (!list.length) return null;
  const errors = list.filter((d) => d.severity === "error").length;
  return (
    <div>
      <p className="label">
        Problems: {errors} error{errors === 1 ? "" : "s"}, {list.length - errors} warning{list.length - errors === 1 ? "" : "s"}
      </p>
      <ul className="mt-1 max-h-48 space-y-1 overflow-auto">
        {list.map((d, i) => (
          <li key={i} className="flex items-stretch gap-1">
            <button
              type="button"
              onClick={() => onPick(d)}
              className={`min-w-0 flex-1 border-2 px-2 py-1 text-left font-mono text-xs hover:bg-surface ${d.severity === "error" ? "border-signal bg-signal/10" : "border-amber bg-amber/15"}`}
            >
              <span className="font-bold">
                {d.severity === "error" ? "✖" : "⚠"} line {d.line}
                {d.col ? `:${d.col}` : ""}
              </span>{" "}
              {d.message}
            </button>
            <button type="button" onClick={() => onAsk(d)} className="chip shrink-0" aria-label={`Ask PXL about line ${d.line}`}>
              💬 ASK PXL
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
      <p className="label">{title}</p>
      <pre className="mt-1 max-h-64 overflow-auto border-2 border-line bg-crt p-2 font-mono text-xs whitespace-pre-wrap text-phosphor">{text}</pre>
    </div>
  );
}

function Tests({
  fileId,
  problemKey,
  tests,
  setTests,
  results,
  onAsk,
}: {
  fileId: string;
  problemKey: string | null;
  tests: Test[];
  setTests: (t: Test[]) => void;
  results: (RunResult & { ok: true })["runs"] | null;
  onAsk: (n: number, t: Test, r: (RunResult & { ok: true })["runs"][number]) => void;
}) {
  const update = (n: number, patch: Partial<Test>) => setTests(tests.map((t, i) => (i === n ? { ...t, ...patch } : t)));
  const [importing, setImporting] = useState(false);
  return (
    <section aria-labelledby="ide-tests" className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="ide-tests" className="font-pixel text-[10px] text-title">
          TESTS
        </h2>
        <span className="ml-auto flex flex-wrap gap-2">
          <button type="button" onClick={() => setImporting(!importing)} aria-expanded={importing} className="chip">
            ⇩ IMPORT {problemKey ? "FROM CODEFORCES" : "SAMPLES"}
          </button>
          <button type="button" disabled={tests.length >= LIMITS.tests} onClick={() => setTests([...tests, { input: "", expected: "" }])} className="chip">
            + ADD TEST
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
      {tests.length === 0 && <p className="font-term text-lg text-ink/75">&gt; no tests yet. press ⇩ IMPORT to grab the problem&apos;s samples.</p>}
      <ol className="space-y-3">
        {tests.map((t, n) => {
          const r = results?.[n];
          const v = r ? VERDICT[r.verdict] : null;
          return (
            <li key={n} className="border-[3px] border-line bg-surface p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="font-pixel text-[9px]">TEST {n + 1}</span>
                {v && <span className={`border-2 border-line px-1.5 font-pixel text-[8px] leading-relaxed ${v.color}`}>{v.label}</span>}
                {r && r.verdict !== "compile-error" && <span className="font-term text-base text-ink/75">{r.ms} ms</span>}
                {r && r.verdict !== "accepted" && r.verdict !== "compile-error" && (
                  <button type="button" onClick={() => onAsk(n, t, r)} className="chip">
                    💬 ASK PXL WHY
                  </button>
                )}
                <button type="button" onClick={() => setTests(tests.filter((_, i) => i !== n))} className="chip chip-danger ml-auto">
                  REMOVE
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor={`t-in-${n}`} className="label block">
                    Input
                  </label>
                  <textarea id={`t-in-${n}`} value={t.input} onChange={(e) => update(n, { input: e.target.value })} rows={4} spellCheck={false} className="field mt-1 font-mono text-xs" />
                </div>
                <div>
                  <label htmlFor={`t-ex-${n}`} className="label block">
                    Expected output
                  </label>
                  <textarea id={`t-ex-${n}`} value={t.expected} onChange={(e) => update(n, { expected: e.target.value })} rows={4} spellCheck={false} className="field mt-1 font-mono text-xs" />
                </div>
                <div className="sm:col-span-2">
                  <p className="label">Your output</p>
                  <pre className={`mt-1 max-h-[6.5rem] min-h-12 overflow-auto border-2 p-2 font-mono text-xs whitespace-pre-wrap ${r?.verdict === "accepted" ? "border-phosphor bg-phosphor/10" : r ? "border-signal bg-signal/5" : "border-ink/20 bg-panel"}`}>
                    {r ? r.stdout || r.stderr || "(nothing printed)" : "—"}
                  </pre>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
