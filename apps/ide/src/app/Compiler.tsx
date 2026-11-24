"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Jump } from "@/components/Editor";
import { OutputDiff } from "@/components/OutputDiff";
import { FileMenu } from "@/components/FileMenu";
import { IdeTimer } from "@/components/IdeTimer";
import { Pxl } from "@/components/Pxl";
import { LANGUAGES, type Language, type RunResult, TEMPLATES, isLanguage } from "@/lib/ide";
import { type Diagnostic, parseDiagnostics } from "@/lib/ide-diagnostics";
import { decodeShare, encodeShare } from "@/lib/share";

const Editor = dynamic(() => import("@/components/Editor").then((m) => m.Editor), {
  ssr: false,
  loading: () => <div className="h-full min-h-[420px] border-2 border-line bg-surface" />,
});

// PXL IDE, the standalone online compiler: files live in this browser
// (localStorage), code runs on PXL Arena's sandboxed runner (no login, no
// run limits), and share links carry the code in the URL's #hash.

const RUN_URL = process.env.NEXT_PUBLIC_RUN_URL ?? "https://arena.psutacm.com/api/ide/public-run";
const STORE = "pxl-ide:files";
const ACTIVE = "pxl-ide:active";
const MAX_FILES = 30;
const PANEL = "pxl-ide:panel";
/** The input/output panel stays between 280px and 60% of the window. */
const clampPanel = (w: number) => Math.round(Math.min(Math.max(w, 280), (typeof window === "undefined" ? 1600 : window.innerWidth) * 0.6));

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
  const [renaming, setRenaming] = useState(false);
  // The input/output panel's width in px (desktop), dragged with the separator and remembered.
  const [panel, setPanel] = useState(420);
  const panelRef = useRef<HTMLElement>(null);
  const runAbortRef = useRef<AbortController | null>(null);
  const file = files.find((f) => f.id === activeId) ?? files[0];
  const fileRef = useRef(file);
  const showExpectedRef = useRef(showExpected);
  useEffect(() => {
    fileRef.current = file;
    showExpectedRef.current = showExpected;
  }, [file, showExpected]);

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
      try {
        const w = Number(localStorage.getItem(PANEL));
        if (w) setPanel(clampPanel(w));
      } catch {}
      setReady(true);
    }, 0);
    return () => {
      clearTimeout(t);
      runAbortRef.current?.abort();
    };
  }, []);

  // Save files a moment after typing stops (and immediately on pagehide/hidden).
  useEffect(() => {
    if (!ready) return;
    const save = () => {
      try {
        localStorage.setItem(STORE, JSON.stringify(files));
      } catch {}
    };
    const hidden = () => document.visibilityState === "hidden" && save();
    const t = setTimeout(save, 300);
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [files, ready]);

  // Save active tab & panel width independently without re-serializing all files.
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(ACTIVE, activeId);
    } catch {}
  }, [activeId, ready]);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(PANEL, String(Math.round(panel)));
    } catch {}
  }, [panel, ready]);

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    let latest = panel;
    const move = (ev: PointerEvent) => {
      latest = clampPanel(window.innerWidth - ev.clientX);
      panelRef.current?.style.setProperty("--panel", `${latest}px`);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.cursor = "";
      setPanel(latest);
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const update = useCallback((patch: Partial<File>) => setFiles((fs) => fs.map((f) => (f.id === activeId ? { ...f, ...patch } : f))), [activeId]);
  const onCodeChange = useCallback((code: string) => update({ code }), [update]);

  const switchTo = (id: string) => {
    runAbortRef.current?.abort();
    setActiveId(id);
    setResult(null);
    setConfirm(null);
    setRenaming(false);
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
    if (runAbortRef.current) return;
    const target = fileRef.current;
    const controller = new AbortController();
    runAbortRef.current = controller;
    const timer = setTimeout(() => controller.abort(), 20_000);
    setRunning(true);
    setNote(null);
    try {
      const res = await fetch(RUN_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          language: target.language,
          code: target.code,
          inputs: [{ input: target.input, ...(showExpectedRef.current && target.expected.trim() ? { expected: target.expected } : {}) }],
        }),
      });
      const data = (await res.json().catch(() => ({ ok: false, error: `The runner answered ${res.status}.` }))) as RunResult;
      if (!controller.signal.aborted && fileRef.current.id === target.id) {
        setResult({ language: target.language, data });
      }
    } catch {
      if (!controller.signal.aborted && fileRef.current.id === target.id) {
        setResult({ language: target.language, data: { ok: false, error: "Couldn't reach the runner. Check your connection and try again." } });
      }
    } finally {
      clearTimeout(timer);
      if (runAbortRef.current === controller) {
        runAbortRef.current = null;
        setRunning(false);
      }
    }
  }, []);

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

  const output = !result ? (
    <p className="px-1 py-4 text-center text-sm text-ink/60">Press ▶ Run (Ctrl/⌘+Enter) and the output shows up here.</p>
  ) : !result.data.ok ? (
    result.data.compile ? (
      <>
        <Badge verdict="compile-error" />
        <Problems list={diagnostics} onPick={goTo} />
        <pre className="out">{result.data.compile}</pre>
      </>
    ) : (
      <p className="border-2 border-line bg-amber/40 px-3 py-2 text-sm">{result.data.error}</p>
    )
  ) : out?.verdict === "compile-error" ? (
    // The runner reports a failed compile as a run with that verdict and the compiler's messages.
    <>
      <Badge verdict="compile-error" />
      <Problems list={diagnostics} onPick={goTo} />
      <pre className="out">{result.data.compile || out.stderr}</pre>
    </>
  ) : (
    out && (
      <>
        <p className="flex flex-wrap items-center gap-2">
          <Badge verdict={out.verdict} />
          <span className="font-term text-lg">{out.ms} ms</span>
          {out.exitCode !== 0 && out.verdict !== "time-limit" && <span className="font-term text-lg text-ink/70">exit code {out.exitCode}</span>}
        </p>
        {out.verdict === "wrong-answer" && out.expected !== undefined && <OutputDiff expected={out.expected} got={out.stdout} />}
        {result.data.compile && <pre className="out !border-amber">{result.data.compile}</pre>}
        <pre className="out min-h-16">{out.stdout || "(nothing printed)"}</pre>
        {out.truncated && <p className="text-xs text-ink/70">Output cut after 64,000 characters.</p>}
        {out.stderr && (
          <>
            <Problems list={diagnostics} onPick={goTo} />
            <pre className="out !border-signal">{out.stderr}</pre>
          </>
        )}
      </>
    )
  );

  const langShort = (l: Language) => (l === "cpp" ? "C++" : l === "java" ? "Java" : "Py");

  return (
    // The whole window, like a desktop editor: title bar, explorer, editor, input/output, status bar.
    <div className="flex min-h-dvh flex-col bg-[var(--code-bg)] text-ink md:h-dvh md:overflow-hidden">
      <style>{`.out{max-height:24rem;overflow:auto;border:2px solid var(--color-line);background:var(--color-surface);padding:.5rem;font-family:var(--font-plex-mono),monospace;font-size:.8rem;white-space:pre-wrap}`}</style>

      {/* Title bar */}
      <header className="flex h-11 shrink-0 items-center gap-2 border-b-[3px] border-line bg-navy px-2 text-paper sm:gap-3 sm:px-3">
        <a href="https://psutacm.com" className="flex shrink-0 items-center gap-2" aria-label="PSUT ACM">
          {/* PXL wears today's seasonal or holiday outfit (LookFx). */}
          <Pxl size={22} animate={false} />
          <span className="font-pixel hidden text-[9px] lg:inline">
            PXL <span className="text-phosphor">IDE</span>
          </span>
        </a>
        <label className="sr-only" htmlFor="file-lang">Language</label>
        <select id="file-lang" value={file.language} onChange={(e) => changeLanguage(e.target.value as Language)} className="h-8 border-2 border-paper/40 bg-navy px-1 font-term text-lg text-paper">
          {(Object.keys(LANGUAGES) as Language[]).map((l) => (
            <option key={l} value={l}>{LANGUAGES[l].label}</option>
          ))}
        </select>
        <FileMenu onShare={share} onDownload={download} />
        <span className="ml-auto flex items-center gap-2 font-term text-lg sm:gap-3">
          <IdeTimer fileId={file.id} className="h-8 shrink-0 border-2 max-sm:hidden border-paper/40 px-2 tabular-nums hover:text-phosphor aria-pressed:border-phosphor aria-pressed:text-phosphor" />
          <button type="button" onClick={run} disabled={running} aria-busy={running} className="h-8 shrink-0 border-2 border-line bg-signal px-3 font-pixel text-[9px] text-white hover:brightness-110 disabled:opacity-60">
            {running ? "RUNNING…" : "▶ RUN"}
          </button>
          <a href="https://arena.psutacm.com" className="hidden hover:text-phosphor md:inline">arena ↗</a>
        </span>
      </header>

      {note && (
        <p role="status" className="shrink-0 border-b-2 border-line bg-sky px-3 py-1 text-sm break-all text-ink">
          {note}{" "}
          <button type="button" onClick={() => setNote(null)} className="underline">ok</button>
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Explorer (desktop) */}
        <aside aria-label="Files" className="hidden w-52 shrink-0 flex-col border-r-2 border-line/40 bg-panel md:flex">
          <div className="flex items-center justify-between px-3 py-2">
            <span className="font-pixel text-[8px] tracking-widest text-ink/70">EXPLORER</span>
            <button type="button" onClick={addFile} className="px-1 text-lg leading-none hover:text-acm" aria-label="New file" title="New file">＋</button>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {files.map((f) => (
              <li key={f.id}>
                {f.id === file.id && renaming ? (
                  <input
                    autoFocus
                    value={f.name}
                    maxLength={40}
                    onChange={(e) => update({ name: e.target.value })}
                    onBlur={() => setRenaming(false)}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === "Escape") && setRenaming(false)}
                    aria-label="File name"
                    className="w-full border-y-2 border-acm bg-[var(--code-bg)] px-3 py-1 font-mono text-sm outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => switchTo(f.id)}
                    onDoubleClick={() => { switchTo(f.id); setRenaming(true); }}
                    aria-current={f.id === file.id ? "true" : undefined}
                    title="Double-click to rename"
                    className={`flex w-full items-center gap-2 px-3 py-1 text-left font-mono text-sm ${f.id === file.id ? "bg-acm/20 font-semibold" : "hover:bg-ink/5"}`}
                  >
                    <span className="w-8 shrink-0 font-term text-base text-acm">{langShort(f.language)}</span>
                    <span className="truncate">{f.name || "untitled"}</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-3 border-t-2 border-line/30 px-3 py-2 font-mono text-xs">
            <button type="button" onClick={() => setRenaming(true)} className="hover:text-acm hover:underline">rename</button>
            {confirm === "reset" ? (
              <button type="button" onClick={() => { update({ code: TEMPLATES[file.language] }); setConfirm(null); }} className="font-semibold text-signal underline">reset?</button>
            ) : (
              <button type="button" onClick={() => setConfirm("reset")} className="hover:text-acm hover:underline" title="Back to the starter code">reset</button>
            )}
            {confirm === "delete" ? (
              <button type="button" onClick={() => { removeFile(); setConfirm(null); }} className="font-semibold text-signal underline">delete?</button>
            ) : (
              <button type="button" onClick={() => setConfirm("delete")} className="hover:text-signal hover:underline">delete</button>
            )}
          </div>
        </aside>

        {/* Editor with its tabs */}
        <section aria-label="Editor" className="flex min-h-[55dvh] min-w-0 flex-1 flex-col md:min-h-0">
          <div role="tablist" aria-label="Open files" className="flex shrink-0 overflow-x-auto border-b-2 border-line/40 bg-panel">
            {files.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={f.id === file.id}
                onClick={() => switchTo(f.id)}
                className={`shrink-0 border-r-2 border-line/30 px-3 py-1.5 font-mono text-sm ${f.id === file.id ? "-mb-0.5 border-b-2 border-b-[var(--code-bg)] bg-[var(--code-bg)] font-semibold" : "text-ink/70 hover:bg-ink/5"}`}
              >
                {f.name || "untitled"}
                <span className="ml-1.5 text-xs text-acm">{langShort(f.language)}</span>
              </button>
            ))}
            <button type="button" onClick={addFile} className="shrink-0 px-3 py-1.5 font-mono text-sm text-ink/70 hover:bg-ink/5 md:hidden" aria-label="New file">＋</button>
          </div>
          <div className="min-h-0 flex-1">
            <Editor docKey={file.id} value={file.code} language={file.language} onChange={onCodeChange} onRun={run} label={`Code: ${file.name}`} diagnostics={diagnostics} jump={jump} />
          </div>
        </section>

        {/* Drag to resize (desktop) */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the input and output panel"
          aria-valuenow={Math.round(panel)}
          tabIndex={0}
          onPointerDown={startResize}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") setPanel((w) => clampPanel(w + 24));
            if (e.key === "ArrowRight") setPanel((w) => clampPanel(w - 24));
          }}
          className="hidden w-1.5 shrink-0 cursor-col-resize bg-line/30 hover:bg-acm focus:bg-acm md:block"
        />

        {/* Input and output */}
        <section ref={panelRef} aria-label="Input and output" className="flex min-h-0 w-full shrink-0 flex-col border-t-2 border-line/40 bg-panel md:w-[var(--panel)] md:border-t-0" style={{ "--panel": `${panel}px` } as React.CSSProperties}>
          <div className="flex shrink-0 flex-col gap-1 border-b-2 border-line/30 p-2">
            <div className="flex items-center justify-between">
              <label htmlFor="stdin" className="font-pixel text-[8px] tracking-widest text-ink/70">INPUT</label>
              <label className="flex items-center gap-1.5 text-xs">
                <input type="checkbox" checked={showExpected} onChange={(e) => setShowExpected(e.target.checked)} /> compare with expected
              </label>
            </div>
            <textarea id="stdin" value={file.input} onChange={(e) => update({ input: e.target.value })} rows={6} spellCheck={false} placeholder="what your program reads (stdin)" className="w-full resize-y border-2 border-line bg-[var(--code-bg)] p-2 font-mono text-sm outline-none focus:border-acm" />
            {showExpected && (
              <>
                <label htmlFor="expected" className="sr-only">Expected output</label>
                <textarea id="expected" value={file.expected} onChange={(e) => update({ expected: e.target.value })} rows={3} spellCheck={false} placeholder="expected output" className="w-full resize-y border-2 border-line bg-[var(--code-bg)] p-2 font-mono text-sm outline-none focus:border-acm" />
              </>
            )}
          </div>
          <div aria-live="polite" className="min-h-48 flex-1 space-y-2 overflow-y-auto p-2">
            <p className="font-pixel text-[8px] tracking-widest text-ink/70">OUTPUT</p>
            {output}
          </div>
        </section>
      </div>

      {/* Status bar */}
      <footer className="flex h-6 shrink-0 items-center gap-3 overflow-hidden bg-acm px-3 font-mono text-xs whitespace-nowrap text-white">
        <span>{LANGUAGES[file.language].label}</span>
        <span className="hidden sm:inline">Ctrl/⌘+Enter run</span>
        <span className="hidden md:inline">{files.length} file{files.length === 1 ? "" : "s"} · saved in this browser</span>
        <span className="ml-auto hidden lg:inline">sandbox: 5 s per run · no internet</span>
        <a href="https://psutacm.com" className="hover:underline">PSUT ACM</a>
      </footer>
    </div>
  );
}

/** A run's verdict as a colored tag. */
function Badge({ verdict }: { verdict: string }) {
  const v = VERDICT[verdict];
  return <span className={`inline-block border-2 border-line px-2 py-0.5 font-pixel text-[8px] leading-relaxed ${v?.tone ?? "bg-surface"}`}>{v?.label ?? verdict}</span>;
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
