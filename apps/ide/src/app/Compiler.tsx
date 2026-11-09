"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Editor, type Jump } from "@/components/Editor";
import { LANGUAGES, type Language, PUBLIC_LIMITS, type RunResult, TEMPLATES, isLanguage } from "@/lib/ide";
import { type Diagnostic, parseDiagnostics } from "@/lib/ide-diagnostics";
import { decodeShare, encodeShare } from "@/lib/share";

// PXL IDE, the standalone online compiler: files live in this browser
// (localStorage), code runs on PXL Arena's sandboxed runner (no login,
// rate-limited there), and share links carry the code in the URL's #hash.

const RUN_URL = process.env.NEXT_PUBLIC_RUN_URL ?? "https://arena.psutacm.com/api/ide/public-run";
const STORE = "pxl-ide:files";
const ACTIVE = "pxl-ide:active";
const MAX_FILES = 30;

type File = { id: string; name: string; language: Language; code: string; input: string; expected: string };

const newId = () => Math.random().toString(36).slice(2, 10);
const blank = (language: Language = "cpp", name = "main"): File => ({ id: newId(), name, language, code: TEMPLATES[language], input: "", expected: "" });

/** Saved files, or null when there are none (or storage is blocked). */
function load(): { files: File[]; active: string } | null {
  try {
    const files = (JSON.parse(localStorage.getItem(STORE) ?? "null") as File[] | null)?.filter((f) => f && typeof f.id === "string" && isLanguage(f.language));
    if (!files?.length) return null;
    const active = localStorage.getItem(ACTIVE);
    return { files: files.map((f) => ({ ...f, input: f.input ?? "", expected: f.expected ?? "" })), active: files.some((f) => f.id === active) ? active! : files[0].id };
  } catch {
    return null;
  }
}

const VERDICT: Record<string, { label: string; tone: string }> = {
  ok: { label: "RAN OK", tone: "bg-phosphor" },
  accepted: { label: "MATCHES EXPECTED", tone: "bg-phosphor" },
  "wrong-answer": { label: "DIFFERENT FROM EXPECTED", tone: "bg-signal text-white" },
  "runtime-error": { label: "RUNTIME ERROR", tone: "bg-signal text-white" },
  "time-limit": { label: `TIME LIMIT (5 s)`, tone: "bg-amber" },
  "compile-error": { label: "COMPILE ERROR", tone: "bg-signal text-white" },
};

export function Compiler() {
  const [files, setFiles] = useState<File[]>(() => [blank()]);
  const [activeId, setActiveId] = useState<string>(files[0].id);
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ language: Language; data: RunResult } | null>(null);
  const [jump, setJump] = useState<Jump | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"delete" | "reset" | null>(null);
  const [showExpected, setShowExpected] = useState(false);
  const file = files.find((f) => f.id === activeId) ?? files[0];

  // Load saved files, then a shared one from the link (as a new file), after mount.
  useEffect(() => {
    const t = setTimeout(async () => {
      const saved = load();
      let list = saved?.files ?? [blank()];
      let active = saved?.active ?? list[0].id;
      const shared = await decodeShare(window.location.hash);
      if (shared) {
        const f: File = { id: newId(), name: shared.name, language: shared.language, code: shared.code, input: shared.input, expected: "" };
        list = [...list, f].slice(-MAX_FILES);
        active = f.id;
        history.replaceState(null, "", window.location.pathname);
        setNote(`Opened the shared file "${shared.name}". It's saved in this browser now.`);
      }
      setFiles(list);
      setActiveId(active);
      setReady(true);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // Save on every change (after loading, so the defaults never overwrite saved files).
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(STORE, JSON.stringify(files));
      localStorage.setItem(ACTIVE, activeId);
    } catch {}
  }, [files, activeId, ready]);

  const update = useCallback((patch: Partial<File>) => setFiles((fs) => fs.map((f) => (f.id === activeId ? { ...f, ...patch } : f))), [activeId]);

  const switchTo = (id: string) => {
    setActiveId(id);
    setResult(null);
    setConfirm(null);
  };

  const addFile = () => {
    if (files.length >= MAX_FILES) return setNote(`That's ${MAX_FILES} files: delete one first.`);
    const f = blank(file.language, `file${files.length + 1}`);
    setFiles([...files, f]);
    switchTo(f.id);
  };

  const removeFile = () => {
    const rest = files.filter((f) => f.id !== file.id);
    const next = rest.length ? rest : [blank()];
    setFiles(next);
    switchTo(next[Math.max(0, files.findIndex((f) => f.id === file.id) - 1)]?.id ?? next[0].id);
  };

  // A new language swaps in its starter code, unless you've written something.
  const changeLanguage = (language: Language) => {
    const untouched = !file.code.trim() || Object.values(TEMPLATES).includes(file.code);
    update({ language, ...(untouched ? { code: TEMPLATES[language] } : {}) });
    setResult(null);
  };

  const run = useCallback(async () => {
    if (running) return;
    setRunning(true);
    setNote(null);
    try {
      const res = await fetch(RUN_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ language: file.language, code: file.code, inputs: [{ input: file.input, ...(showExpected && file.expected.trim() ? { expected: file.expected } : {}) }] }),
      });
      const data = (await res.json().catch(() => ({ ok: false, error: `The runner answered ${res.status}.` }))) as RunResult;
      setResult({ language: file.language, data });
    } catch {
      setResult({ language: file.language, data: { ok: false, error: "Couldn't reach the runner. Check your connection and try again." } });
    } finally {
      setRunning(false);
    }
  }, [running, file, showExpected]);

  const share = async () => {
    const url = `${window.location.origin}/#${await encodeShare({ name: file.name, language: file.language, code: file.code, input: file.input })}`;
    try {
      await navigator.clipboard.writeText(url);
      setNote("Link copied. Anyone who opens it gets a copy of this file (the code is in the link itself; nothing is uploaded).");
    } catch {
      setNote(`Copy this link: ${url}`);
    }
  };

  const download = () => {
    const ext = LANGUAGES[file.language].file.split(".").pop();
    const name = file.language === "java" ? "Main.java" : `${file.name.replace(/[^\w.-]+/g, "_") || "main"}.${ext}`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([file.code], { type: "text/plain" }));
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const diagnostics = useMemo(() => (result ? parseDiagnostics(result.language, result.data) : []), [result]);
  const goTo = (d: Diagnostic) => setJump((j) => ({ line: d.line, col: d.col, n: (j?.n ?? 0) + 1 }));
  const out = result?.data.ok ? result.data.runs[0] : null;

  return (
    <div className="mx-auto flex max-w-[1600px] flex-col gap-3 px-3 py-3 sm:px-4 lg:h-[calc(100vh-8.5rem)]">
      {/* Files */}
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Files" className="flex min-w-0 flex-1 gap-1 overflow-x-auto pb-1">
          {files.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={f.id === file.id}
              onClick={() => switchTo(f.id)}
              className={`shrink-0 border-2 border-line px-3 py-1 font-term text-lg ${f.id === file.id ? "bg-navy text-paper" : "bg-panel hover:bg-sky/60"}`}
            >
              {f.name || "untitled"}
              <span className="ml-1.5 text-sm opacity-70">{f.language === "cpp" ? "C++" : f.language === "java" ? "Java" : "Py"}</span>
            </button>
          ))}
          <button type="button" onClick={addFile} className="shrink-0 border-2 border-dashed border-line px-3 py-1 font-term text-lg hover:bg-sky/60" aria-label="New file">
            + new
          </button>
        </div>
      </div>

      {/* The active file's bar */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="file-name">File name</label>
        <input id="file-name" value={file.name} maxLength={40} onChange={(e) => update({ name: e.target.value })} className="field !w-40 !py-1.5" />
        <label className="sr-only" htmlFor="file-lang">Language</label>
        <select id="file-lang" value={file.language} onChange={(e) => changeLanguage(e.target.value as Language)} className="field !w-auto !py-1.5">
          {(Object.keys(LANGUAGES) as Language[]).map((l) => (
            <option key={l} value={l}>{LANGUAGES[l].label}</option>
          ))}
        </select>
        <button type="button" onClick={run} disabled={running} aria-busy={running} className="btn btn-danger !py-2">
          {running ? "RUNNING…" : "▶ RUN"}
        </button>
        <button type="button" onClick={share} className="btn btn-ghost !py-2">⇪ SHARE</button>
        <button type="button" onClick={download} className="btn btn-ghost !py-2">⇩ DOWNLOAD</button>
        <span className="ml-auto flex gap-2">
          {confirm === "reset" ? (
            <button type="button" onClick={() => { update({ code: TEMPLATES[file.language] }); setConfirm(null); }} className="chip chip-danger">YES, RESET THE CODE</button>
          ) : (
            <button type="button" onClick={() => setConfirm("reset")} className="chip">RESET</button>
          )}
          {confirm === "delete" ? (
            <button type="button" onClick={() => { removeFile(); setConfirm(null); }} className="chip chip-danger">YES, DELETE &quot;{file.name}&quot;</button>
          ) : (
            <button type="button" onClick={() => setConfirm("delete")} className="chip">DELETE</button>
          )}
        </span>
      </div>
      {note && (
        <p role="status" className="border-2 border-line bg-sky/60 px-3 py-1.5 text-sm break-all">
          {note}{" "}
          <button type="button" onClick={() => setNote(null)} className="underline">ok</button>
        </p>
      )}

      {/* Editor | input and output */}
      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="flex min-h-[55vh] flex-col gap-1 lg:min-h-0">
          <div className="min-h-0 flex-1 border-[3px] border-line">
            <Editor key={file.id} value={file.code} language={file.language} onChange={(code) => update({ code })} onRun={run} label={`Code: ${file.name}`} diagnostics={diagnostics} jump={jump} />
          </div>
          <p className="text-xs text-ink/70">
            <kbd>Ctrl/⌘+Enter</kbd> run · <kbd>Tab</kbd> indent · <kbd>Esc</kbd> then <kbd>Tab</kbd> to leave the editor · {PUBLIC_LIMITS.runsPerHour} runs an hour
          </p>
        </div>

        <div className="flex min-h-0 flex-col gap-3 lg:overflow-y-auto lg:pr-1">
          <div>
            <label htmlFor="stdin" className="text-sm font-semibold">Input</label>
            <textarea id="stdin" value={file.input} onChange={(e) => update({ input: e.target.value })} rows={5} spellCheck={false} placeholder="what your program reads (stdin)" className="field mt-1 font-mono text-sm" />
            <label className="mt-1 flex items-center gap-2 text-xs">
              <input type="checkbox" checked={showExpected} onChange={(e) => setShowExpected(e.target.checked)} /> compare with an expected output
            </label>
            {showExpected && (
              <>
                <label htmlFor="expected" className="sr-only">Expected output</label>
                <textarea id="expected" value={file.expected} onChange={(e) => update({ expected: e.target.value })} rows={3} spellCheck={false} placeholder="expected output" className="field mt-1 font-mono text-sm" />
              </>
            )}
          </div>

          <section aria-label="Output" aria-live="polite" className="space-y-2">
            <p className="text-sm font-semibold">Output</p>
            {!result ? (
              <p className="border-2 border-dashed border-line/30 px-4 py-6 text-center text-sm text-ink/70">Press ▶ Run and the output shows up here.</p>
            ) : !result.data.ok ? (
              <>
                {result.data.compile ? (
                  <>
                    <span className={`inline-block border-2 border-line px-2 py-0.5 font-pixel text-[8px] leading-relaxed ${VERDICT["compile-error"].tone}`}>{VERDICT["compile-error"].label}</span>
                    <Problems list={diagnostics} onPick={goTo} />
                    <pre className="max-h-72 overflow-auto border-2 border-line bg-surface p-2 font-mono text-xs whitespace-pre-wrap">{result.data.compile}</pre>
                  </>
                ) : (
                  <p className="border-2 border-line bg-amber/40 px-3 py-2 text-sm">{result.data.error}</p>
                )}
              </>
            ) : out?.verdict === "compile-error" ? (
              // The runner reports a failed compile as a run with that verdict and the compiler's messages.
              <>
                <span className={`inline-block border-2 border-line px-2 py-0.5 font-pixel text-[8px] leading-relaxed ${VERDICT["compile-error"].tone}`}>{VERDICT["compile-error"].label}</span>
                <Problems list={diagnostics} onPick={goTo} />
                <pre className="max-h-72 overflow-auto border-2 border-line bg-surface p-2 font-mono text-xs whitespace-pre-wrap">{result.data.compile || out.stderr}</pre>
              </>
            ) : (
              out && (
                <>
                  <p className="flex flex-wrap items-center gap-2">
                    <span className={`inline-block border-2 border-line px-2 py-0.5 font-pixel text-[8px] leading-relaxed ${VERDICT[out.verdict]?.tone ?? "bg-surface"}`}>{VERDICT[out.verdict]?.label ?? out.verdict}</span>
                    <span className="font-term text-lg">{out.ms} ms</span>
                    {out.exitCode !== 0 && out.verdict !== "time-limit" && <span className="font-term text-lg text-ink/70">exit code {out.exitCode}</span>}
                  </p>
                  {result.data.compile && <pre className="max-h-32 overflow-auto border-2 border-amber bg-amber/10 p-2 font-mono text-xs whitespace-pre-wrap">{result.data.compile}</pre>}
                  <pre className="max-h-96 min-h-16 overflow-auto border-2 border-line bg-surface p-2 font-mono text-sm whitespace-pre-wrap">{out.stdout || "(nothing printed)"}</pre>
                  {out.truncated && <p className="text-xs text-ink/70">Output cut after 64,000 characters.</p>}
                  {out.stderr && (
                    <>
                      <Problems list={diagnostics} onPick={goTo} />
                      <pre className="max-h-48 overflow-auto border-2 border-signal bg-signal/5 p-2 font-mono text-xs whitespace-pre-wrap">{out.stderr}</pre>
                    </>
                  )}
                  {out.verdict === "wrong-answer" && out.expected !== undefined && (
                    <div>
                      <p className="text-xs font-semibold">Expected</p>
                      <pre className="max-h-48 overflow-auto border-2 border-line bg-surface p-2 font-mono text-sm whitespace-pre-wrap">{out.expected}</pre>
                    </div>
                  )}
                </>
              )
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

/** Compiler and runtime errors as clickable lines (jump to them in the editor). */
function Problems({ list, onPick }: { list: Diagnostic[]; onPick: (d: Diagnostic) => void }) {
  if (!list.length) return null;
  return (
    <ul className="space-y-1">
      {list.slice(0, 8).map((d, i) => (
        <li key={i}>
          <button type="button" onClick={() => onPick(d)} className="w-full border-2 border-line bg-surface px-2 py-1 text-left font-mono text-xs hover:bg-sky/60">
            <span className="font-bold">
              {d.severity === "error" ? "✖" : "⚠"} line {d.line}
              {d.col ? `:${d.col}` : ""}
            </span>{" "}
            {d.message}
          </button>
        </li>
      ))}
    </ul>
  );
}
