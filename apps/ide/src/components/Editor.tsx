"use client";

import { acceptCompletion } from "@codemirror/autocomplete";
import { indentLess, indentMore, temporarilySetTabFocusMode } from "@codemirror/commands";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from "@codemirror/lint";
import { search } from "@codemirror/search";
import { Compartment, EditorSelection, EditorState, Prec, type Text } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";
import { yCollab } from "y-codemirror.next";
import type { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { createPxlSearchPanel, openFindPanel, searchUiStateField } from "@/components/editor-search-panel";
import type { Language } from "@/lib/ide";
import type { Diagnostic } from "@/lib/ide-diagnostics";
import { isInternalVimBurst } from "@/lib/vim-mode";

type VimModule = typeof import("@replit/codemirror-vim");

const vimSaveHandlers = new WeakMap<EditorView, () => void>();
const yjsUndoManagers = new WeakMap<EditorView, Y.UndoManager>();
let vimModulePromise: Promise<VimModule> | null = null;

function loadVim(): Promise<VimModule> {
  if (!vimModulePromise) {
    vimModulePromise = import("@replit/codemirror-vim")
      .then((m) => {
        m.Vim.defineEx("write", "w", (cm) => {
          vimSaveHandlers.get(cm.cm6)?.();
        });
        m.Vim.defineEx("wq", "wq", (cm) => {
          vimSaveHandlers.get(cm.cm6)?.();
        });
        m.Vim.defineEx("quit", "q", () => {
          // Safe no-op in browser IDE so muscle-memory :q does not error.
        });

        const origUndo = m.CodeMirror.commands.undo;
        const origRedo = m.CodeMirror.commands.redo;
        m.CodeMirror.commands.undo = (cm) => {
          const um = yjsUndoManagers.get(cm.cm6);
          if (um) {
            um.undo();
            return;
          }
          origUndo(cm);
        };
        m.CodeMirror.commands.redo = (cm) => {
          const um = yjsUndoManagers.get(cm.cm6);
          if (um) {
            um.redo();
            return;
          }
          origRedo(cm);
        };

        return m;
      })
      .catch((err) => {
        vimModulePromise = null;
        throw err;
      });
  }
  return vimModulePromise;
}

function readVimRegisters(m: VimModule): string[] {
  const ctrl = m.Vim.getRegisterController();
  const out: string[] = [];
  const unnamed = ctrl.unnamedRegister?.toString();
  if (unnamed) out.push(unnamed);
  for (const reg of Object.values(ctrl.registers)) {
    const text = reg?.toString();
    if (text) out.push(text);
  }
  return out;
}

// The code editor: CodeMirror 6 with the Arena's colors, custom top-docked
// Find & Replace panel, and direct copy/paste/burst hooks for Contest Mode.

const LANG = {
  cpp: () => import("@codemirror/lang-cpp").then((m) => m.cpp()),
  java: () => import("@codemirror/lang-java").then((m) => m.java()),
  python: () => import("@codemirror/lang-python").then((m) => m.python()),
} satisfies Record<Language, () => Promise<unknown>>;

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
  "&": { backgroundColor: "var(--code-bg)", color: "var(--color-ink)", height: "100%" },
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
  ".cm-ySelectionInfo": {
    fontFamily: "var(--font-plex-mono), ui-monospace, monospace",
    fontSize: "11px",
    fontWeight: "600",
    padding: "1px 5px",
    borderRadius: "2px",
    opacity: "0.95",
  },
  // Search match highlights
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in srgb, var(--color-amber) 35%, transparent)",
    outline: "1px solid color-mix(in srgb, var(--color-amber) 80%, transparent)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "color-mix(in srgb, var(--color-acm) 45%, transparent)",
    outline: "2px solid var(--color-acm)",
  },
  ".cm-selectionMatch": {
    backgroundColor: "color-mix(in srgb, var(--color-acm) 18%, transparent)",
  },
  // Custom top-docked Find & Replace panel
  ".cm-panels": {
    backgroundColor: "var(--color-panel)",
    color: "var(--color-ink)",
    fontFamily: "var(--font-plex-mono), ui-monospace, monospace",
  },
  ".cm-panels.cm-panels-top": {
    borderBottom: "2px solid var(--color-line)",
  },
  ".cm-panels.cm-panels-bottom": {
    borderTop: "2px solid var(--color-line)",
  },
  ".cm-vim-panel": {
    padding: "3px 8px",
    fontSize: "12px",
    fontFamily: "var(--font-plex-mono), ui-monospace, monospace",
    display: "flex",
    alignItems: "center",
    gap: "6px",
    backgroundColor: "var(--color-panel)",
    color: "var(--color-ink)",
  },
  ".cm-vim-panel input": {
    backgroundColor: "var(--code-bg)",
    color: "var(--color-ink)",
    border: "1px solid var(--color-line)",
    padding: "1px 6px",
    fontFamily: "inherit",
    fontSize: "12px",
    outline: "none",
  },
  ".cm-vim-panel input:focus": {
    borderColor: "var(--color-acm)",
  },
  "&.cm-focused .cm-fat-cursor": {
    background: "color-mix(in srgb, var(--color-acm) 65%, transparent) !important",
    color: "var(--color-ink) !important",
  },
  "&:not(.cm-focused) .cm-fat-cursor": {
    background: "none !important",
    outline: "1px solid var(--color-acm) !important",
    color: "transparent !important",
  },
  ".cm-pxl-search": {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "6px 8px",
    fontSize: "12px",
  },
  ".cm-pxl-search-row": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "4px",
  },
  ".cm-pxl-search-spacer": {
    width: "24px",
    flexShrink: "0",
  },
  ".cm-pxl-search-input": {
    flex: "1 1 160px",
    minWidth: "120px",
    height: "26px",
    padding: "0 8px",
    backgroundColor: "var(--code-bg)",
    color: "var(--color-ink)",
    border: "2px solid var(--color-line)",
    fontFamily: "var(--font-plex-mono), ui-monospace, monospace",
    fontSize: "12px",
    outline: "none",
  },
  ".cm-pxl-search-input:focus": {
    borderColor: "var(--color-acm)",
  },
  ".cm-pxl-search-toggles": {
    display: "inline-flex",
    alignItems: "center",
    gap: "2px",
  },
  ".cm-pxl-search-toggle": {
    height: "26px",
    minWidth: "26px",
    padding: "0 6px",
    backgroundColor: "var(--color-surface)",
    color: "color-mix(in srgb, var(--color-ink) 72%, transparent)",
    border: "2px solid color-mix(in srgb, var(--color-line) 55%, transparent)",
    fontFamily: "var(--font-plex-mono), ui-monospace, monospace",
    fontSize: "11px",
    fontWeight: "700",
    cursor: "pointer",
  },
  ".cm-pxl-search-toggle:hover": {
    borderColor: "var(--color-line)",
    color: "var(--color-ink)",
  },
  ".cm-pxl-search-toggle[aria-pressed='true']": {
    backgroundColor: "var(--color-acm)",
    borderColor: "var(--color-acm)",
    color: "white",
  },
  ".cm-pxl-search-count": {
    minWidth: "74px",
    textAlign: "right",
    fontSize: "11px",
    fontVariantNumeric: "tabular-nums",
    color: "color-mix(in srgb, var(--color-ink) 68%, transparent)",
    padding: "0 4px",
    whiteSpace: "nowrap",
  },
  ".cm-pxl-search-count[data-state='none'], .cm-pxl-search-count[data-state='error']": {
    color: "var(--color-signal)",
    fontWeight: "600",
  },
  ".cm-pxl-search-count[data-state='flash']": {
    color: "var(--color-acm)",
    fontWeight: "700",
  },
  ".cm-pxl-search-nav": {
    display: "inline-flex",
    alignItems: "center",
    gap: "3px",
  },
  ".cm-pxl-search-btn": {
    height: "26px",
    width: "24px",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "var(--color-surface)",
    color: "var(--color-ink)",
    border: "2px solid color-mix(in srgb, var(--color-line) 55%, transparent)",
    fontFamily: "var(--font-plex-mono), ui-monospace, monospace",
    fontSize: "13px",
    lineHeight: "1",
    cursor: "pointer",
  },
  ".cm-pxl-search-btn:hover:not(:disabled)": {
    borderColor: "var(--color-acm)",
    color: "var(--color-acm)",
  },
  ".cm-pxl-search-btn:disabled": {
    opacity: "0.38",
    cursor: "not-allowed",
  },
  ".cm-pxl-search-action": {
    height: "26px",
    padding: "0 10px",
    backgroundColor: "var(--color-surface)",
    color: "var(--color-ink)",
    border: "2px solid var(--color-line)",
    fontFamily: "var(--font-plex-mono), ui-monospace, monospace",
    fontSize: "11px",
    fontWeight: "600",
    cursor: "pointer",
    whiteSpace: "nowrap",
  },
  ".cm-pxl-search-action:hover:not(:disabled)": {
    backgroundColor: "var(--color-acm)",
    borderColor: "var(--color-acm)",
    color: "white",
  },
  ".cm-pxl-search-action:disabled": {
    opacity: "0.4",
    cursor: "not-allowed",
  },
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

function span(doc: Text, d: Pick<Diagnostic, "line" | "col">) {
  const line = doc.line(Math.min(Math.max(d.line, 1), doc.lines));
  if (d.col === null) return { from: line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0), to: line.to };
  const from = line.from + Math.min(d.col - 1, line.length);
  const word = /^\w+/.exec(line.text.slice(from - line.from))?.[0].length ?? 1;
  return { from, to: Math.min(line.to, from + word) };
}

export type Jump = { line: number; col: number | null; n: number };
export type SearchSignal = { mode: "find" | "replace"; n: number };

const fontTheme = (px: number) => EditorView.theme({ "&": { fontSize: `${px}px` } });

export function Editor({
  docId,
  value,
  language,
  onChange,
  onRun,
  readOnly = false,
  label,
  diagnostics,
  jump,
  searchSignal,
  onSelection,
  fontSize = 15,
  yText = null,
  awareness = null,
  onCopyText,
  onPasteText,
  onCodeBurst,
  vimMode = false,
  onSave,
}: {
  docId?: string;
  value: string;
  language: Language;
  onChange?: (v: string) => void;
  onRun?: () => void;
  readOnly?: boolean;
  label: string;
  diagnostics?: Diagnostic[];
  jump?: Jump | null;
  searchSignal?: SearchSignal | null;
  onSelection?: (text: string) => void;
  fontSize?: number;
  /** Optional Yjs collaborative text buffer; when set, Yjs owns the document content and live cursors. */
  yText?: Y.Text | null;
  /** Optional Yjs awareness instance for live collaborator cursors and selections. */
  awareness?: Awareness | null;
  onCopyText?: (text: string) => void;
  onPasteText?: (text: string) => boolean | void;
  onCodeBurst?: (text: string) => void;
  vimMode?: boolean;
  onSave?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lang = useRef(new Compartment());
  const readOnlyComp = useRef(new Compartment());
  const vimComp = useRef(new Compartment());
  const vimModRef = useRef<VimModule | null>(null);
  const states = useRef(new Map<string, EditorState>());
  const activeDoc = useRef<string | undefined>(docId);
  const activeYText = useRef<Y.Text | null>(yText);
  const undoManagerRef = useRef<Y.UndoManager | null>(null);
  const size = useRef(new Compartment());
  const externalSync = useRef(false);
  const lastDomPasteAt = useRef(0);

  const cb = useRef({ onChange, onRun, onSave, onSelection, onCopyText, onPasteText, onCodeBurst, readOnly, fontSize, label, vimMode });
  useEffect(() => {
    cb.current = { onChange, onRun, onSave, onSelection, onCopyText, onPasteText, onCodeBurst, readOnly, fontSize, label, vimMode };
  }, [onChange, onRun, onSave, onSelection, onCopyText, onPasteText, onCodeBurst, readOnly, fontSize, label, vimMode]);

  const buildState = useRef((doc: string, yt: Y.Text | null, aw: Awareness | null, ro: boolean) => {
    undoManagerRef.current?.destroy();
    undoManagerRef.current = null;
    const collabExt = yt
      ? (() => {
          if (ro) return [yCollab(yt, aw, { undoManager: false })];
          const um = new Y.UndoManager(yt);
          undoManagerRef.current = um;
          return [yCollab(yt, aw, { undoManager: um })];
        })()
      : [];

    return EditorState.create({
      doc: yt ? yt.toString() : doc,
      extensions: [
        Prec.highest(
          EditorView.domEventHandlers({
            keydown(e, v) {
              const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform);
              const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
              if (!mod || e.shiftKey) return false;
              if (!e.altKey && e.key === "Enter") {
                e.preventDefault();
                cb.current.onRun?.();
                return true;
              }
              if (e.code === "KeyF") {
                e.preventDefault();
                openFindPanel(v, e.altKey ? "replace" : "find");
                return true;
              }
              return false;
            },
          }),
        ),
        vimComp.current.of(cb.current.vimMode && vimModRef.current ? Prec.high(vimModRef.current.vim({ status: true })) : []),
        keymap.of([
          {
            key: "Mod-h",
            preventDefault: true,
            run: (v) => {
              openFindPanel(v, "replace");
              return true;
            },
          },
        ]),
        basicSetup,
        searchUiStateField,
        search({ top: true, createPanel: createPxlSearchPanel }),
        tabKeys,
        lintGutter(),
        indentUnit.of("    "),
        lang.current.of([]),
        theme,
        size.current.of(fontTheme(cb.current.fontSize)),
        syntaxHighlighting(highlight),
        readOnlyComp.current.of([EditorState.readOnly.of(ro), EditorView.editable.of(!ro)]),
        EditorView.contentAttributes.of({ "aria-label": cb.current.label }),
        ...collabExt,
        EditorView.domEventHandlers({
          copy(_e, v) {
            const sel = v.state.selection.main;
            const text = sel.empty ? v.state.doc.lineAt(sel.head).text : v.state.sliceDoc(sel.from, sel.to);
            if (text) cb.current.onCopyText?.(text);
            return false;
          },
          cut(_e, v) {
            const sel = v.state.selection.main;
            const text = sel.empty ? v.state.doc.lineAt(sel.head).text : v.state.sliceDoc(sel.from, sel.to);
            if (text) cb.current.onCopyText?.(text);
            return false;
          },
          paste(e) {
            const text = e.clipboardData?.getData("text/plain") ?? "";
            if (text) {
              lastDomPasteAt.current = Date.now();
              if (cb.current.onPasteText?.(text) === false) {
                e.preventDefault();
                return true;
              }
            }
            return false;
          },
          drop(e) {
            const text = e.dataTransfer?.getData("text/plain") ?? "";
            if (text && !e.dataTransfer?.types.includes("Files")) {
              lastDomPasteAt.current = Date.now();
              if (cb.current.onPasteText?.(text) === false) {
                e.preventDefault();
                return true;
              }
            }
            return false;
          },
        }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) {
            if (!yt) cb.current.onChange?.(u.state.doc.toString());

            if (!externalSync.current && !yt) {
              const isUndoRedo = u.transactions.some((tr) => tr.isUserEvent("undo") || tr.isUserEvent("redo"));
              const isIndent = u.transactions.some((tr) => tr.isUserEvent("input.indent"));
              const isReplace = u.transactions.some((tr) => tr.isUserEvent("input.replace"));
              const isPasteTr = u.transactions.some((tr) => tr.isUserEvent("input.paste"));
              if (!isUndoRedo && !isIndent) {
                let inserted = "";
                let maxSingleInsert = 0;
                u.changes.iterChanges((_fA, _tA, _fB, _tB, ins) => {
                  const s = ins.toString();
                  inserted += s;
                  if (s.length > maxSingleInsert) maxSingleInsert = s.length;
                });
                if (isPasteTr && inserted && Date.now() - lastDomPasteAt.current > 250) {
                  lastDomPasteAt.current = Date.now();
                  cb.current.onPasteText?.(inserted);
                } else if (
                  !isPasteTr &&
                  (!isReplace || maxSingleInsert >= 60) &&
                  inserted.length >= 60 &&
                  inserted.trim().length >= 20 &&
                  Date.now() - lastDomPasteAt.current > 250
                ) {
                  const vimMod = vimModRef.current;
                  const suppress =
                    cb.current.vimMode &&
                    Boolean(vimMod?.getCM(u.view)) &&
                    isInternalVimBurst(inserted, {
                      registerTexts: vimMod ? readVimRegisters(vimMod) : [],
                      prevDoc: u.startState.doc.toString(),
                    });
                  if (!suppress) cb.current.onCodeBurst?.(inserted);
                }
              }
            }
          }
          if (u.selectionSet || u.docChanged) {
            const sel = u.state.selection.main;
            cb.current.onSelection?.(sel.empty ? "" : u.state.sliceDoc(sel.from, sel.to));
          }
        }),
      ],
    });
  });

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: buildState.current(value, yText, awareness, readOnly),
    });
    view.current = v;
    vimSaveHandlers.set(v, () => cb.current.onSave?.());
    if (undoManagerRef.current) yjsUndoManagers.set(v, undoManagerRef.current);
    else yjsUndoManagers.delete(v);
    return () => {
      vimSaveHandlers.delete(v);
      yjsUndoManagers.delete(v);
      undoManagerRef.current?.destroy();
      undoManagerRef.current = null;
      v.destroy();
    };
    // Created once; language, tab state, Yjs binding, and outside value changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Swap EditorState when switching file tabs or binding to a different Y.Text.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    if (yText !== activeYText.current) {
      activeYText.current = yText;
      activeDoc.current = docId;
      v.setState(buildState.current(value, yText, awareness, readOnly));
      if (undoManagerRef.current) yjsUndoManagers.set(v, undoManagerRef.current);
      else yjsUndoManagers.delete(v);
      return;
    }
    if (yText || docId === activeDoc.current) return;
    if (activeDoc.current) states.current.set(activeDoc.current, v.state);
    activeDoc.current = docId;
    const saved = docId ? states.current.get(docId) : undefined;
    const next = saved && saved.doc.toString() === value ? saved : buildState.current(value, null, null, readOnly);
    v.setState(next);
    yjsUndoManagers.delete(v);
  }, [docId, value, yText, awareness, readOnly]);

  const prevReadOnly = useRef(readOnly);
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    if (yText && prevReadOnly.current !== readOnly) {
      prevReadOnly.current = readOnly;
      v.setState(buildState.current(value, yText, awareness, readOnly));
      if (undoManagerRef.current) yjsUndoManagers.set(v, undoManagerRef.current);
      else yjsUndoManagers.delete(v);
      return;
    }
    prevReadOnly.current = readOnly;
    v.dispatch({
      effects: readOnlyComp.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
    });
  }, [readOnly, docId, yText, value, awareness]);

  const prevVimMode = useRef(vimMode);
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    if (prevVimMode.current !== vimMode) {
      prevVimMode.current = vimMode;
      states.current.clear();
    }
    if (!vimMode) {
      if (vimModRef.current?.getCM(v)) {
        v.dispatch({ effects: vimComp.current.reconfigure([]) });
      }
      return;
    }
    if (vimModRef.current) {
      if (!vimModRef.current.getCM(v)) {
        v.dispatch({ effects: vimComp.current.reconfigure(Prec.high(vimModRef.current.vim({ status: true }))) });
      }
      return;
    }
    let current = true;
    loadVim()
      .then((m) => {
        vimModRef.current = m;
        if (current && view.current && !m.getCM(view.current)) {
          view.current.dispatch({ effects: vimComp.current.reconfigure(Prec.high(m.vim({ status: true }))) });
        }
      })
      .catch(() => {
        // Ignore chunk load failure; editor remains usable in standard mode.
      });
    return () => {
      current = false;
    };
  }, [vimMode, docId, yText, readOnly]);

  useEffect(() => {
    view.current?.dispatch({ effects: size.current.reconfigure(fontTheme(fontSize)) });
  }, [fontSize, docId, yText]);

  useEffect(() => {
    let current = true;
    LANG[language]().then((ext) => {
      if (current) view.current?.dispatch({ effects: lang.current.reconfigure(ext as never) });
    });
    return () => {
      current = false;
    };
  }, [language, docId, yText]);

  // Replace the text when it changes from outside (solo mode only; Yjs manages collaborative text).
  useEffect(() => {
    if (yText) return;
    const v = view.current;
    if (v && v.state.doc.toString() !== value) {
      externalSync.current = true;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
      externalSync.current = false;
    }
  }, [value, yText]);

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

  useEffect(() => {
    const v = view.current;
    if (!v || !searchSignal) return;
    openFindPanel(v, searchSignal.mode);
  }, [searchSignal]);

  return (
    <div
      ref={host}
      onPaste={(e) => {
        if (view.current?.contentDOM.contains(e.target as Node)) return;
        const text = e.clipboardData?.getData("text/plain") ?? "";
        if (text) {
          lastDomPasteAt.current = Date.now();
          if (cb.current.onPasteText?.(text) === false) e.preventDefault();
        }
      }}
      className="relative z-0 isolate h-full min-h-[420px] overflow-hidden border-2 border-line bg-surface md:min-h-0"
    />
  );
}
