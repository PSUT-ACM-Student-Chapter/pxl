"use client";

import { acceptCompletion } from "@codemirror/autocomplete";
import { indentLess, indentMore, temporarilySetTabFocusMode } from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { python } from "@codemirror/lang-python";
import { indentUnit } from "@codemirror/language";
import { Compartment, EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";
import type { Language } from "@/lib/ide";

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

export function Editor({ value, language, onChange, onRun, readOnly = false, label }: { value: string; language: Language; onChange?: (v: string) => void; onRun?: () => void; readOnly?: boolean; label: string }) {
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

  return <div ref={host} className="h-full min-h-[420px] overflow-hidden border-[3px] border-ink bg-white" />;
}
