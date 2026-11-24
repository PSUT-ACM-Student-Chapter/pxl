"use client";

import { acceptCompletion } from "@codemirror/autocomplete";
import { indentLess, indentMore, temporarilySetTabFocusMode } from "@codemirror/commands";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from "@codemirror/lint";
import { Compartment, EditorSelection, EditorState, type Text } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";
import type { Language } from "@/lib/ide";
import type { Diagnostic } from "@/lib/ide-diagnostics";

// The code editor: CodeMirror 6 with the Arena's colors. It works without
// eval or extra scripts, so it fits the site's Content-Security-Policy.

// Each language's parser is its own chunk, loaded when a file in that language is open.
const LANG = {
  cpp: () => import("@codemirror/lang-cpp").then((m) => m.cpp()),
  java: () => import("@codemirror/lang-java").then((m) => m.java()),
  python: () => import("@codemirror/lang-python").then((m) => m.python()),
} satisfies Record<Language, () => Promise<unknown>>;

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

// Colors come from CSS variables (globals.css: --code-*), so the editor follows light/dark mode.
const theme = EditorView.theme({
  "&": { fontSize: "15px", backgroundColor: "var(--code-bg)", color: "var(--color-ink)", height: "100%" },
  ".cm-content": { fontFamily: "var(--font-plex-mono), ui-monospace, monospace", caretColor: "var(--color-ink)" },
  ".cm-cursor": { borderLeftColor: "var(--color-ink)" },
  ".cm-gutters": { backgroundColor: "var(--color-panel)", color: "var(--code-muted)", borderRight: "2px solid var(--color-line)" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--color-acm) 9%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--color-acm) 18%, transparent)", color: "var(--color-ink)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": { backgroundColor: "color-mix(in srgb, var(--color-acm) 30%, transparent) !important" },
  ".cm-tooltip": { backgroundColor: "var(--color-panel)", color: "var(--color-ink)", border: "2px solid var(--color-line)" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--color-acm)", color: "white" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { overflow: "auto" },
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword], color: "var(--code-keyword)" },
  { tag: [t.typeName, t.className, t.standard(t.typeName)], color: "var(--code-type)" },
  { tag: [t.string, t.special(t.string), t.character], color: "var(--code-string)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--code-number)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--code-comment)", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: "var(--code-function)" },
  { tag: [t.processingInstruction, t.meta], color: "var(--code-meta)" },
  { tag: t.definition(t.variableName), color: "var(--code-def)" },
]);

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
  docKey,
  value,
  language,
  onChange,
  onRun,
  readOnly = false,
  label,
  diagnostics,
  jump,
  onSelection,
}: {
  /** Optional file id: switching it swaps EditorState in place, keeping undo history and cursor position. */
  docKey?: string;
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
  /** The highlighted text whenever it changes ("" when nothing is selected). */
  onSelection?: (text: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lang = useRef(new Compartment());
  const attrs = useRef(new Compartment());
  const states = useRef(new Map<string, EditorState>());
  const activeKey = useRef(docKey);
  const lastEmitted = useRef(value);
  // Latest callbacks without re-creating the editor.
  const cb = useRef({ onChange, onRun, onSelection });
  useEffect(() => {
    cb.current = { onChange, onRun, onSelection };
  }, [onChange, onRun, onSelection]);

  const makeState = (doc: string) =>
    EditorState.create({
      doc,
      extensions: [
        // Ctrl/Cmd+Enter runs the code (before basicSetup's own Mod-Enter binding).
        keymap.of([{ key: "Mod-Enter", preventDefault: true, run: () => (cb.current.onRun?.(), true) }]),
        basicSetup,
        tabKeys,
        lintGutter(),
        indentUnit.of("    "),
        lang.current.of([]),
        theme,
        syntaxHighlighting(highlight),
        EditorState.readOnly.of(readOnly),
        attrs.current.of(EditorView.contentAttributes.of({ "aria-label": label })),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) {
            const next = u.state.doc.toString();
            lastEmitted.current = next;
            cb.current.onChange?.(next);
          }
          if (u.selectionSet || u.docChanged) {
            const sel = u.state.selection.main;
            cb.current.onSelection?.(sel.empty ? "" : u.state.sliceDoc(sel.from, sel.to));
          }
        }),
      ],
    });

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: makeState(value),
    });
    view.current = v;
    const saved = states.current;
    return () => {
      saved.clear();
      v.destroy();
    };
    // Created once; docKey, language, label and outside value changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Swap cached EditorState when switching files without tearing down EditorView.
  useEffect(() => {
    const v = view.current;
    if (!v || docKey === activeKey.current) return;
    if (activeKey.current) {
      states.current.delete(activeKey.current);
      states.current.set(activeKey.current, v.state);
      if (states.current.size > 30) {
        const oldest = states.current.keys().next().value;
        if (oldest !== undefined) states.current.delete(oldest);
      }
    }
    activeKey.current = docKey;
    const cached = docKey ? states.current.get(docKey) : undefined;
    const nextState = cached ?? makeState(value);
    v.setState(nextState);
    if (nextState.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: nextState.doc.length, insert: value } });
    }
    lastEmitted.current = value;
    const sel = v.state.selection.main;
    cb.current.onSelection?.(sel.empty ? "" : v.state.sliceDoc(sel.from, sel.to));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  useEffect(() => {
    let current = true;
    LANG[language]().then((ext) => {
      // A quick switch to another language: only the latest one applies.
      if (current) view.current?.dispatch({ effects: lang.current.reconfigure(ext as never) });
    });
    return () => {
      current = false;
    };
  }, [language, docKey]);

  useEffect(() => {
    view.current?.dispatch({ effects: attrs.current.reconfigure(EditorView.contentAttributes.of({ "aria-label": label })) });
  }, [label]);

  // Replace the text when it changes from outside (e.g. switching to a language template).
  useEffect(() => {
    const v = view.current;
    if (!v || value === lastEmitted.current) return;
    lastEmitted.current = value;
    if (v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const list: CmDiagnostic[] = (diagnostics ?? []).map((d) => ({ ...span(v.state.doc, d), severity: d.severity, message: d.message }));
    v.dispatch(setDiagnostics(v.state, list));
  }, [diagnostics, docKey]);

  useEffect(() => {
    const v = view.current;
    if (!v || !jump) return;
    const { from } = span(v.state.doc, jump);
    v.dispatch({ selection: EditorSelection.cursor(from), scrollIntoView: true });
    v.focus();
  }, [jump]);

  return <div ref={host} className="h-full min-h-[420px] overflow-hidden border-2 border-line bg-surface" />;
}
