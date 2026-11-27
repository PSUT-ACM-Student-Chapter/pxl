"use client";

import dynamic from "next/dynamic";
import { OutputDiff } from "@/components/OutputDiff";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { currentTimer, downloadName, type Language, LANGUAGES, LIMITS, parseFileName, type RunResult, TEMPLATES, timerTotal } from "@/lib/ide";
import { type Diagnostic, parseDiagnostics } from "@/lib/ide-diagnostics";
import { bookmarklet, IMPORT_MARK, isCodeforces, parseSamples, readSamplesMessage, SAMPLES_HASH } from "@/lib/ide-samples";
import { appendToCheatSheetAction, deleteFileAction, saveDefaultTemplateAction, saveFileAction, setTemplateKindAction, shareAction, shareSamplesAction } from "./actions";
import type { Jump } from "./Editor";
import { AUTO_TIMER_KEY, IdeTimer } from "./IdeTimer";
import { ThemeToggle } from "@/components/nav/ThemeToggle";

const Editor = dynamic(() => import("./Editor").then((m) => m.Editor), { ssr: false });
const MAX_UPLOAD_BYTES = 512_000;

type Test = { input: string; expected: string };
type TemplateKind = "template" | "trick" | "cheatsheet" | "starter";
type File = {
  id: string;
  title: string;
  language: Language;
  code: string;
  stdin: string;
  tests: Test[];
  problemKey: string | null;
  shareToken: string | null;
  templateKind: TemplateKind | null;
};

const PRESENT_SIZE = "pxl-ide:present-size";
const PANEL_KEY = "pxl-arena:panel";
const DEFAULT_PRESENT_SIZE = 24;
const clampFont = (n: number) => Math.min(Math.max(Math.round(n), 16), 36);
const clampPanel = (w: number) => Math.round(Math.min(Math.max(w, 300), (typeof window === "undefined" ? 1600 : window.innerWidth) * 0.6));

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
export function Workspace({
  file,
  theme,
  canPublish = false,
  userTemplates = {},
}: {
  file: File;
  theme: "system" | "light" | "dark";
  canPublish?: boolean;
  userTemplates?: Partial<Record<Language, string>>;
}) {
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
  // Presentation mode for live-coding on a projector: hides chrome, enlarges code, collapses I/O until needed.
  const [presenting, setPresenting] = useState(false);
  const [presentSize, setPresentSize] = useState(DEFAULT_PRESENT_SIZE);
  const [showIo, setShowIo] = useState(true);
  const [panelWidth, setPanelWidth] = useState(460);
  const [myTemplates, setMyTemplates] = useState<Partial<Record<Language, string>>>(userTemplates);
  const [templateKind, setTemplateKind] = useState<TemplateKind | null>(file.templateKind);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [autoTimer, setAutoTimer] = useState(false);
  const [timerStart, setTimerStart] = useState(0);
  const [timerPrompt, setTimerPrompt] = useState(false);
  const [dragging, setDragging] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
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

  const fileMenuRef = useRef<HTMLDetailsElement>(null);
  const closeFileMenu = () => {
    if (fileMenuRef.current) fileMenuRef.current.open = false;
  };
  const lastValidTitle = useRef(file.title);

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

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const fs = Number(localStorage.getItem(PRESENT_SIZE));
        if (fs) setPresentSize(clampFont(fs));
        const pw = Number(localStorage.getItem(PANEL_KEY));
        if (pw) setPanelWidth(clampPanel(pw));
        const auto = localStorage.getItem(AUTO_TIMER_KEY) === "1";
        setAutoTimer(auto);
        // If this is a fresh file from a starter template and the timer hasn't run yet, offer or auto-start it.
        const starter = (userTemplates[file.language] ?? TEMPLATES[file.language]).trim();
        const isFresh = !file.code.trim() || file.code.trim() === starter || file.code.trim() === TEMPLATES[file.language].trim();
        if (isFresh) {
          const now = Date.now();
          const { t: cur } = currentTimer(file.id, now, (k) => localStorage.getItem(k));
          if (cur.since === null && timerTotal(cur, now) === 0) {
            if (auto) setTimerStart((n) => n + 1);
            else setTimerPrompt(true);
          }
        }
      } catch {}
    }, 0);
    return () => clearTimeout(t);
    // Run once on file mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id]);

  const setAutoTimerPref = (next: boolean) => {
    setAutoTimer(next);
    try {
      localStorage.setItem(AUTO_TIMER_KEY, next ? "1" : "0");
    } catch {}
  };

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4500);
    return () => clearTimeout(t);
  }, [notice]);

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    let latest = panelWidth;
    const move = (ev: PointerEvent) => {
      const raw = window.innerWidth - ev.clientX - 16;
      if (raw < 180) {
        setShowIo(false);
        up();
        return;
      }
      latest = clampPanel(raw);
      setPanelWidth(latest);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
      try {
        localStorage.setItem(PANEL_KEY, String(Math.round(latest)));
      } catch {}
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const togglePresent = useCallback(() => {
    const next = !presenting;
    setPresenting(next);
    setShowIo(!next);
  }, [presenting]);

  const stepFont = (delta: number) =>
    setPresentSize((s) => {
      const next = clampFont(s + delta);
      try {
        localStorage.setItem(PRESENT_SIZE, String(next));
      } catch {}
      return next;
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setConfirmTrash(false);
        setConfirmReset(false);
        closeFileMenu();
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.code === "KeyP") {
        e.preventDefault();
        togglePresent();
      } else if (e.code === "KeyJ") {
        e.preventDefault();
        setShowIo((v) => !v);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (fileMenuRef.current?.open && !fileMenuRef.current.contains(e.target as Node)) {
        fileMenuRef.current.open = false;
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [togglePresent]);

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
    const safeTitle = parseFileName(title).ok ? title : lastValidTitle.current;
    latestRef.current = { title: safeTitle, language, code, stdin, tests };
    if (first.current) {
      first.current = false;
      return;
    }
    dirtyRef.current = true;
    setSaved("unsaved");
    try {
      localStorage.setItem(draftKey, JSON.stringify({ title: safeTitle, language, code, stdin, tests }));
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

  const starterFor = (lang: Language) => myTemplates[lang] ?? TEMPLATES[lang];

  const switchLanguage = (next: Language) => {
    // Swap in the new language's starter code only if this file still has the old starter code.
    if (code.trim() === starterFor(language).trim() || code.trim() === TEMPLATES[language].trim() || !code.trim()) setCode(starterFor(next));
    setLanguage(next);
  };

  const run = useCallback(
    async (mode: "run" | "tests") => {
      if (running) return;
      // Every test is sent (even half-filled ones), so results line up with the tests by position.
      const inputs = mode === "run" ? [{ input: stdin }] : tests.map((t) => ({ input: t.input, expected: t.expected }));
      if (!inputs.length) return;
      void flushSave();
      setShowIo(true);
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

  const commitTitle = () => {
    const parsed = parseFileName(title);
    if (!parsed.ok) {
      setTitle(lastValidTitle.current);
      setNotice(`Unsupported extension ".${parsed.ext}". Use .cpp, .java, or .py (or no extension).`);
      return;
    }
    const nextTitle = parsed.base.slice(0, 80) || "Untitled";
    lastValidTitle.current = nextTitle;
    setTitle(nextTitle);
    if (parsed.language && parsed.language !== language) {
      switchLanguage(parsed.language);
      setNotice(`Switched "${nextTitle}" to ${LANGUAGES[parsed.language].label}.`);
    }
  };

  const uploadLocalFile = async (picked: globalThis.File) => {
    if (picked.size > MAX_UPLOAD_BYTES) {
      setNotice(`File is too large (max ${Math.round(MAX_UPLOAD_BYTES / 1024)} KB).`);
      return;
    }
    const parsed = parseFileName(picked.name, { requireFile: true });
    if (!parsed.ok) {
      setNotice(`Unsupported file type ".${parsed.ext}". Only C++ (.cpp), Java (.java), and Python (.py) files are supported.`);
      return;
    }
    const raw = (await picked.text()).slice(0, LIMITS.codeChars);
    if (parsed.language) setLanguage(parsed.language);
    setCode(raw);
    if (title === "Untitled") {
      const nextTitle = parsed.base.slice(0, 80) || "Untitled";
      lastValidTitle.current = nextTitle;
      setTitle(nextTitle);
    }
    setNotice(`Loaded "${picked.name}" into this file.`);
  };

  const saveDefaultTemplate = async () => {
    const res = await saveDefaultTemplateAction(language, code);
    if (!res.ok) return setNotice(res.error);
    setMyTemplates((m) => ({ ...m, [language]: code }));
    setNotice(`Saved as your default ${LANGUAGES[language].label} starter template. New empty files will start with this code.`);
  };

  const clearDefaultTemplate = async () => {
    const res = await saveDefaultTemplateAction(language, null);
    if (!res.ok) return setNotice(res.error);
    setMyTemplates((m) => {
      const next = { ...m };
      delete next[language];
      return next;
    });
    setNotice(`Reset your default ${LANGUAGES[language].label} starter template.`);
  };

  const appendCheatSheet = async () => {
    const res = await appendToCheatSheetAction(title, code);
    setNotice(res.ok ? "Appended to your Coach Mode cheat sheet (CHEAT_SHEET.TXT)." : res.error);
  };

  const changeTemplateKind = async (next: string) => {
    const res = await setTemplateKindAction(file.id, next);
    if (!res) return;
    setTemplateKind(res.templateKind);
    setShare(res.shareToken);
    setNotice(res.templateKind ? `Published to club templates as "${res.templateKind}".` : "Removed from club templates.");
  };

  const toggleShare = async () => {
    const next = await shareAction(file.id, !share);
    setShare(next);
    if (!next) setTemplateKind(null);
  };
  const shareUrl = share ? `${process.env.NEXT_PUBLIC_APP_URL ?? "https://arena.psutacm.com"}/ide/s/${share}` : null;
  const ioVisible = showIo;

  return (
    // The IDE always takes the whole screen (globals.css hides the site's top bar, footer and tabs around it).
    <div className="ide-workspace flex min-h-[calc(100dvh-1.5rem)] flex-col gap-3 lg:h-[calc(100dvh-1.5rem)] lg:min-h-0">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b-2 border-line/30 pb-3">
        {/* The file: where you are and what you're writing. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          {!presenting && (
            <Link href="/" className="grid h-9 w-9 shrink-0 rotate-45 place-items-center border-2 border-line bg-acm" aria-label="Back to the PXL Arena">
              <span className="-rotate-45 font-pixel text-[7px] text-white">acm</span>
            </Link>
          )}
          <label className="sr-only" htmlFor="ide-title">
            File name
          </label>
          <input
            id="ide-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.currentTarget.blur();
              }
            }}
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
          {presenting ? (
            <>
              <span className="inline-flex items-center border-2 border-line bg-panel" role="group" aria-label="Editor font size">
                <button type="button" onClick={() => stepFont(-2)} disabled={presentSize <= 16} aria-label="Decrease font size" className="px-2 py-1 text-sm font-semibold hover:bg-sky/60 disabled:opacity-40">
                  A−
                </button>
                <span className="border-x-2 border-line/30 px-2 font-mono text-xs tabular-nums">{presentSize}px</span>
                <button type="button" onClick={() => stepFont(2)} disabled={presentSize >= 36} aria-label="Increase font size" className="px-2 py-1 text-sm font-semibold hover:bg-sky/60 disabled:opacity-40">
                  A+
                </button>
              </span>
              <button
                type="button"
                onClick={() => setShowIo((v) => !v)}
                aria-pressed={showIo}
                className={`chip ${showIo ? "!bg-acm !text-white" : ""}`}
                title="Show or hide input and output"
              >
                I/O
              </button>
              <button type="button" onClick={toggleShare} className="chip" title={share ? "Stop sharing this file" : "Share a read-only link"}>
                {share ? "🔗 SHARED" : "🔗 SHARE"}
              </button>
              <button type="button" onClick={() => run("run")} disabled={Boolean(running)} className="btn !px-5 !py-2.5" aria-busy={running === "run"} title="Ctrl/⌘ + Enter">
                {running === "run" ? "RUNNING…" : "▶ RUN"}
              </button>
              {tests.length > 0 && (
                <button
                  type="button"
                  onClick={() => run("tests")}
                  disabled={Boolean(running)}
                  className="btn btn-ghost !px-5 !py-2.5"
                  aria-busy={running === "tests"}
                >
                  {running === "tests" ? "TESTING…" : "✔ TESTS"}
                </button>
              )}
              <ThemeToggle initial={theme} />
              <button type="button" onClick={togglePresent} className="btn btn-ghost !px-4 !py-2.5" title="Exit presentation mode (Alt+P)">
                ✕ EXIT
              </button>
            </>
          ) : (
            <>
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
              <button
                type="button"
                onClick={() => void toggleShare()}
                aria-pressed={Boolean(share)}
                className={`chip inline-flex items-center gap-1.5 ${share ? "!bg-phosphor !text-navy" : ""}`}
                title={share ? "Sharing is on — click to stop sharing" : "Share a read-only link"}
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="square" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                  <path d="M11 5.5L5 8.5M11 10.5L5 7.5" />
                  <circle cx="12" cy="4.5" r="1.75" />
                  <circle cx="4" cy="8" r="1.75" />
                  <circle cx="12" cy="11.5" r="1.75" />
                </svg>
                <span>{share ? "SHARED" : "SHARE"}</span>
              </button>
              <button type="button" onClick={togglePresent} className="chip hidden sm:inline-flex" title="Presentation mode for projectors (Alt+P)">
                PRESENT
              </button>
              <button
                type="button"
                onClick={() => setShowIo((v) => !v)}
                aria-pressed={showIo}
                className={`chip ${showIo ? "!bg-acm !text-white" : ""}`}
                title="Show or hide the input/output side panel"
              >
                I/O
              </button>
              <IdeTimer fileId={file.id} startSignal={timerStart} className="chip tabular-nums" />
              <span aria-hidden className="mx-1 hidden h-7 border-l-2 border-line/30 sm:block" />
              {file.problemKey && (
                <a href={problemUrl(file.problemKey)} target="_blank" rel="noreferrer" className="chip" title="Open the problem on Codeforces">
                  {file.problemKey.replace("-", "")} ↗
                </a>
              )}
              <details ref={fileMenuRef} className="relative">
                <summary className="chip">FILE ▾</summary>
                <div className="absolute right-0 z-30 mt-2 w-64 border-2 border-line bg-panel py-1 shadow-[4px_4px_0_0_var(--color-shadow)]">
                  <button type="button" onClick={() => { closeFileMenu(); uploadRef.current?.click(); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-sky/60">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="square" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                      <path d="M8 10V2.5M4.5 6L8 2.5 11.5 6M2.5 11.5v2h11v-2" />
                    </svg>
                    Upload file…
                  </button>
                  <button type="button" onClick={() => { closeFileMenu(); download(); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-sky/60">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="square" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                      <path d="M8 2.5V10M4.5 6.5L8 10l3.5-3.5M2.5 11.5v2h11v-2" />
                    </svg>
                    <span className="truncate">Download {downloadName(title, language, code)}</span>
                  </button>
                  <button type="button" onClick={() => { closeFileMenu(); void appendCheatSheet(); }} className="block w-full px-3 py-2 text-left text-sm hover:bg-sky/60">
                    ＋ Append to cheat sheet
                  </button>
                  <div className="border-t border-line/20">
                    <button type="button" onClick={() => { closeFileMenu(); setConfirmReset(true); }} className="block w-full px-3 py-2 text-left text-sm hover:bg-sky/60">
                      ↺ Reset to starter template
                    </button>
                    <button type="button" onClick={() => { closeFileMenu(); void saveDefaultTemplate(); }} className="block w-full px-3 py-2 text-left text-sm hover:bg-sky/60">
                      ★ Save as my default {language.toUpperCase()} template
                    </button>
                    {myTemplates[language] && (
                      <button type="button" onClick={() => { closeFileMenu(); void clearDefaultTemplate(); }} className="block w-full px-3 py-1.5 text-left text-xs text-ink/75 hover:bg-sky/60">
                        ↺ Reset my default {language.toUpperCase()} template
                      </button>
                    )}
                    <button type="button" onClick={() => { closeFileMenu(); setAutoTimerPref(!autoTimer); }} className="block w-full px-3 py-2 text-left text-sm hover:bg-sky/60">
                      {autoTimer ? "✓ Auto-start timer on new files" : "⏱ Auto-start timer on new files"}
                    </button>
                  </div>
                  {canPublish && (
                    <label className="block border-t border-line/20 px-3 py-2 text-xs text-ink/80">
                      <span className="block font-semibold">Club template</span>
                      <select
                        value={templateKind ?? ""}
                        onChange={(e) => { closeFileMenu(); void changeTemplateKind(e.target.value); }}
                        className="field mt-1 !py-1 text-sm"
                      >
                        <option value="">Not published</option>
                        <option value="template">Template</option>
                        <option value="trick">Trick</option>
                        <option value="cheatsheet">Cheat sheet</option>
                        <option value="starter">Lecture starter</option>
                      </select>
                    </label>
                  )}
                  <Link href="/ide" onClick={closeFileMenu} className="block border-t border-line/20 px-3 py-2 text-sm hover:bg-sky/60">
                    ☰ My files &amp; trash
                  </Link>
                  <button
                    type="button"
                    onClick={() => { closeFileMenu(); setConfirmTrash(true); }}
                    className="flex w-full items-center gap-2 border-t border-line/20 px-3 py-2 text-left text-sm text-signal hover:bg-signal/10"
                  >
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                      <path d="M2.5 4.5h11M6 4.5V2.5h4v2M4 4.5l.7 9h6.6l.7-9M6.5 7v4M9.5 7v4" />
                    </svg>
                    Move to trash
                  </button>
                </div>
              </details>
              <input
                ref={uploadRef}
                type="file"
                accept=".cpp,.cc,.cxx,.h,.hpp,.c,.java,.py"
                className="hidden"
                onChange={(e) => {
                  const picked = e.target.files?.[0];
                  if (picked) void uploadLocalFile(picked);
                  e.target.value = "";
                }}
              />
              <ThemeToggle initial={theme} />
            </>
          )}
        </div>
      </header>
      {confirmReset && (
        <div role="dialog" aria-modal="true" aria-label="Reset file to starter template" className="fixed inset-0 z-50 grid place-items-center bg-navy/60 p-4" onClick={() => setConfirmReset(false)}>
          <div className="w-full max-w-sm border-[3px] border-line bg-panel p-4 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-pixel text-[10px] tracking-widest text-title">RESET TO TEMPLATE?</h2>
            <p className="mt-3 text-sm leading-relaxed">
              Are you sure you want to reset <strong className="font-mono">&ldquo;{title || "Untitled"}&rdquo;</strong> back to your{" "}
              {myTemplates[language] ? "saved default" : "built-in"} {LANGUAGES[language].label} template?
            </p>
            <p className="mt-1.5 text-xs text-ink/75">Your current code in this file will be replaced.</p>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button type="button" onClick={() => setConfirmReset(false)} className="chip">
                CANCEL
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  setCode(starterFor(language));
                  setConfirmReset(false);
                }}
                className="btn !bg-signal !text-white"
              >
                RESET FILE
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmTrash && (
        <div role="dialog" aria-modal="true" aria-label="Move file to trash" className="fixed inset-0 z-50 grid place-items-center bg-navy/60 p-4" onClick={() => setConfirmTrash(false)}>
          <div className="w-full max-w-sm border-[3px] border-line bg-panel p-4 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-pixel text-[10px] tracking-widest text-title">MOVE TO TRASH?</h2>
            <p className="mt-3 text-sm leading-relaxed">
              Are you sure you want to remove <strong className="font-mono">&ldquo;{title || "Untitled"}&rdquo;</strong>?
            </p>
            <p className="mt-1.5 text-xs text-ink/75">
              It won&apos;t be lost — it will stay in <strong>Trash</strong> on your files page so you can restore it anytime.
            </p>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button type="button" onClick={() => setConfirmTrash(false)} className="chip">
                CANCEL
              </button>
              <form action={deleteFileAction}>
                <input type="hidden" name="id" value={file.id} />
                <button autoFocus className="btn !bg-signal !text-white">
                  MOVE TO TRASH
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
      {timerPrompt && (
        <div role="status" className="flex flex-wrap items-center gap-2 border-2 border-line bg-phosphor/40 px-3 py-2 text-sm">
          <span>Started from your starter template — want to start the timer?</span>
          <button
            type="button"
            onClick={() => {
              setTimerStart((n) => n + 1);
              setTimerPrompt(false);
            }}
            className="chip"
          >
            ⏱ START TIMER
          </button>
          <button
            type="button"
            onClick={() => {
              setAutoTimerPref(true);
              setTimerStart((n) => n + 1);
              setTimerPrompt(false);
              setNotice("Auto-start timer enabled. New files will start the timer automatically (toggle anytime in FILE ▾).");
            }}
            className="chip"
          >
            ALWAYS AUTO-START
          </button>
          <button type="button" className="ml-auto px-1.5 text-sm text-ink/70 hover:text-ink" aria-label="Dismiss" onClick={() => setTimerPrompt(false)}>
            ×
          </button>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="fixed right-4 bottom-4 z-40 flex max-w-md items-center gap-3 border-[3px] border-line bg-navy px-3.5 py-2.5 text-sm text-paper shadow-[4px_4px_0_0_var(--color-shadow)]"
        >
          <span className="min-w-0 flex-1 break-words">{notice}</span>
          <button type="button" className="shrink-0 px-1 text-base leading-none text-paper/70 hover:text-paper" aria-label="Dismiss notification" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}
      {shareUrl && (
        <p className="flex flex-wrap items-center gap-2 border-2 border-line bg-sky px-3 py-2 text-sm">
          Anyone with this link can read and copy this file:
          <code className="break-all bg-surface px-1">{shareUrl}</code>
          <button type="button" className="chip" onClick={() => navigator.clipboard?.writeText(shareUrl)}>
            COPY
          </button>
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-5 lg:flex-row lg:gap-0">
        <div
          className={`flex min-h-[60dvh] min-w-0 flex-1 flex-col gap-2 lg:min-h-0 ${dragging ? "ring-4 ring-acm" : ""}`}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDragging(false);
            const picked = e.dataTransfer.files?.[0];
            if (picked) void uploadLocalFile(picked);
          }}
        >
          <div className="min-h-0 flex-1">
            <Editor
              value={code}
              language={language}
              onChange={setCode}
              onRun={() => run("run")}
              label="Code"
              diagnostics={diagnostics}
              jump={jump}
              fontSize={presenting ? presentSize : 15}
            />
          </div>
          {!presenting && (
            <div className="flex min-h-9 flex-wrap items-center gap-2">
              <p className="text-xs text-ink/70">
                <kbd>Ctrl/⌘+Enter</kbd> run · <kbd>Alt+J</kbd> I/O · <kbd>Alt+P</kbd> present · <kbd>Tab</kbd> indent · <kbd>Esc</kbd> then <kbd>Tab</kbd> to leave
              </p>
            </div>
          )}
        </div>

        {!ioVisible && (
          <button
            type="button"
            onClick={() => setShowIo(true)}
            className="ml-2 hidden w-8 shrink-0 flex-col items-center justify-start gap-2 border-2 border-line/40 bg-panel pt-3 text-ink/75 hover:border-acm hover:text-acm lg:flex"
            aria-label="Show input and output side panel"
            title="Show input & output (Alt+J)"
          >
            <span className="font-mono text-base leading-none">‹</span>
            <span className="font-pixel text-[8px] tracking-widest [writing-mode:vertical-rl]">I/O</span>
          </button>
        )}

        {ioVisible && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the input and output side panel"
            aria-valuenow={Math.round(panelWidth)}
            tabIndex={0}
            onPointerDown={startResize}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") setPanelWidth((w) => clampPanel(w + 24));
              if (e.key === "ArrowRight") setPanelWidth((w) => clampPanel(w - 24));
            }}
            className="mx-2 hidden w-1.5 shrink-0 cursor-col-resize bg-line/25 hover:bg-acm focus:bg-acm lg:block"
          />
        )}

        {ioVisible && (
          <div className="flex flex-col gap-4 lg:min-h-0 lg:w-[var(--panel)] lg:shrink-0" style={{ "--panel": `${panelWidth}px` } as React.CSSProperties}>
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
                <textarea id="ide-stdin" value={stdin} onChange={(e) => setStdin(e.target.value)} rows={4} spellCheck={false} className={`field mt-2 font-mono ${presenting ? "text-base" : "text-sm"}`} />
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
        )}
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
