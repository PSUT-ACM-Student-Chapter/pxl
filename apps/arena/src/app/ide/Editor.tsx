"use client";

import { acceptCompletion } from "@codemirror/autocomplete";
import { indentLess, indentMore, temporarilySetTabFocusMode } from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { python } from "@codemirror/lang-python";
import { indentUnit } from "@codemirror/language";
import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from "@codemirror/lint";
import { Compartment, EditorSelection, EditorState, type Text } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";
import type { Language } from "@/lib/ide";
import type { Diagnostic } from "@/lib/ide-diagnostics";

// The code editor: CodeMirror 6 with the Arena's colors. It works without
// eval or extra scripts, so it fits the site's Content-Security-Policy.

const LANG = { cpp: () => cpp(), java: () => java(), python: () => python() } satisfies Record<Language, () => unknown>;

/**
 * Tab accepts an open suggestion, or types spaces up to the next 4-column stop
 * (no tab characters, so Python stays consistent); with text selected it indents
 * the lines. Shift+Tab un-indents. Keyboard users leave the editor with Esc, then
 * Tab (Esc turns on CodeMirror's tab focus mode for 2 seconds).
 */
const tabKeys = keymap.of([
  {
    key: "Tab",
    preventDefault: true,
    run: (view) => {
      if (acceptCompletion(view)) return true;
      const { state } = view;
      if (state.selection.ranges.some((r) => !r.empty)) return indentMore(view);
      view.dispatch(
        state.changeByRange((r) => {
          const col = r.head - state.doc.lineAt(r.head).from;
          const spaces = " ".repeat(4 - (col % 4));
          return { changes: { from: r.head, insert: spaces }, range: EditorSelection.cursor(r.head + spaces.length) };
        }),
        { scrollIntoView: true, userEvent: "input" },
      );
      return true;
    },
    shift: indentLess,
  },
  { key: "Escape", run: temporarilySetTabFocusMode },
]);

const theme = EditorView.theme({
  "&": { fontSize: "14px", backgroundColor: "#fffdf7", height: "100%" },
  ".cm-content": { fontFamily: "var(--font-plex-mono), ui-monospace, monospace", caretColor: "#13162b" },
  ".cm-gutters": { backgroundColor: "#f5f0e3", color: "#8a8c9c", borderRight: "2px solid #13162b" },
  ".cm-activeLine": { backgroundColor: "rgba(0,133,202,0.07)" },
  ".cm-activeLineGutter": { backgroundColor: "rgba(0,133,202,0.15)", color: "#13162b" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { overflow: "auto" },
});

/** Where a problem sits in the text: from its column to the end of that word, or the whole line. */
function span(doc: Text, d: Pick<Diagnostic, "line" | "col">) {
  const line = doc.line(Math.min(Math.max(d.line, 1), doc.lines));
  if (d.col === null) return { from: line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0), to: line.to };
  const from = line.from + Math.min(d.col - 1, line.length);
  const word = /^\w+/.exec(line.text.slice(from - line.from))?.[0].length ?? 1;
  return { from, to: Math.min(line.to, from + word) };
}

export type Jump = { line: number; col: number | null; n: number };

export function Editor({
  value,
  language,
  onChange,
  onRun,
  readOnly = false,
  label,
  diagnostics,
  jump,
}: {
  value: string;
  language: Language;
  onChange?: (v: string) => void;
  onRun?: () => void;
  readOnly?: boolean;
  label: string;
  /** Problems from the last run: underlined, with the message on hover and a mark in the gutter. */
  diagnostics?: Diagnostic[];
  /** Move the cursor to a line (`n` changes on every request, so the same line can be jumped to again). */
  jump?: Jump | null;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lang = useRef(new Compartment());
  // Latest callbacks without re-creating the editor.
  const cb = useRef({ onChange, onRun });
  useEffect(() => {
    cb.current = { onChange, onRun };
  }, [onChange, onRun]);

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          // Ctrl/Cmd+Enter runs the code (before basicSetup's own Mod-Enter binding).
          keymap.of([{ key: "Mod-Enter", preventDefault: true, run: () => (cb.current.onRun?.(), true) }]),
          basicSetup,
          tabKeys,
          lintGutter(),
          indentUnit.of("    "),
          lang.current.of(LANG[language]() as never),
          theme,
          EditorState.readOnly.of(readOnly),
          EditorView.contentAttributes.of({ "aria-label": label }),
          EditorView.updateListener.of((u) => u.docChanged && cb.current.onChange?.(u.state.doc.toString())),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // Created once; the language and outside value changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    view.current?.dispatch({ effects: lang.current.reconfigure(LANG[language]() as never) });
  }, [language]);

  // Replace the text when it changes from outside (e.g. switching to a language template).
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const list: CmDiagnostic[] = (diagnostics ?? []).map((d) => ({ ...span(v.state.doc, d), severity: d.severity, message: d.message }));
    v.dispatch(setDiagnostics(v.state, list));
  }, [diagnostics]);

  useEffect(() => {
    const v = view.current;
    if (!v || !jump) return;
    const { from } = span(v.state.doc, jump);
    v.dispatch({ selection: EditorSelection.cursor(from), scrollIntoView: true });
    v.focus();
  }, [jump]);

  return <div ref={host} className="h-full min-h-[420px] overflow-hidden border-[3px] border-ink bg-surface" />;
}
