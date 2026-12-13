import {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceNext,
  setSearchQuery,
} from "@codemirror/search";
import { StateEffect, StateField } from "@codemirror/state";
import type { EditorView, Panel, ViewUpdate } from "@codemirror/view";
import { buildSearchRegex, computeReplaceChanges } from "@/lib/editor-search";

// Custom top-docked Find & Replace panel for CodeMirror 6.
// Persists raw UI state separately from CodeMirror's compiled SearchQuery so
// ignore-whitespace regex synthesis and invalid intermediate regexes never
// corrupt the user's input.

type SearchUiState = {
  rawSearch: string;
  rawReplace: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regexp: boolean;
  ignoreWhitespace: boolean;
  replaceOpen: boolean;
};

const DEFAULT_UI_STATE: SearchUiState = {
  rawSearch: "",
  rawReplace: "",
  caseSensitive: false,
  wholeWord: false,
  regexp: false,
  ignoreWhitespace: false,
  replaceOpen: false,
};

export const setSearchUiEffect = StateEffect.define<Partial<SearchUiState>>();

export const searchUiStateField = StateField.define<SearchUiState>({
  create: () => DEFAULT_UI_STATE,
  update(value, tr) {
    let next = value;
    for (const e of tr.effects) {
      if (e.is(setSearchUiEffect)) next = { ...next, ...e.value };
    }
    return next;
  },
});

export function openFindPanel(view: EditorView, mode: "find" | "replace") {
  const canReplace = !view.state.readOnly;
  const replaceOpen = mode === "replace" && canReplace;
  const sel = view.state.selection.main;
  const selText =
    !sel.empty && sel.to - sel.from <= 120 && !view.state.sliceDoc(sel.from, sel.to).includes("\n")
      ? view.state.sliceDoc(sel.from, sel.to)
      : null;

  openSearchPanel(view);
  const patch: Partial<SearchUiState> = { replaceOpen };
  if (selText !== null) {
    patch.rawSearch = selText;
    // Reset regex/ignoreWhitespace when explicitly seeding from a new literal selection.
    patch.regexp = false;
    patch.ignoreWhitespace = false;
  }
  view.dispatch({ effects: setSearchUiEffect.of(patch) });

  requestAnimationFrame(() => {
    const root = view.dom.querySelector<HTMLElement>(".cm-pxl-search");
    if (!root) return;
    const findInput = root.querySelector<HTMLInputElement>('input[name="search"]');
    const replaceInput = root.querySelector<HTMLInputElement>('input[name="replace"]');
    if (replaceOpen && findInput?.value && replaceInput) {
      replaceInput.focus();
      replaceInput.select();
    } else if (findInput) {
      findInput.focus();
      findInput.select();
    }
  });
}

const MAX_COUNT = 5_000;
const MAX_REPLACE = 20_000;

function countMatches(view: EditorView, query: SearchQuery): { current: number; total: number; capped: boolean } {
  if (!query.search || !query.valid) return { current: 0, total: 0, capped: false };
  try {
    const sel = view.state.selection.main;
    const cursor = query.getCursor(view.state.doc);
    let total = 0;
    let current = 0;
    let capped = false;
    let prevFrom = -1;
    let prevTo = -1;
    let next = cursor.next();
    while (!next.done) {
      const { from, to } = next.value;
      if (from === prevFrom && to === prevTo) break;
      prevFrom = from;
      prevTo = to;
      total++;
      if (current === 0 && from === sel.from && to === sel.to) {
        current = total;
      }
      if (total >= MAX_COUNT) {
        capped = true;
        break;
      }
      next = cursor.next();
    }
    return { current, total, capped };
  } catch {
    return { current: 0, total: 0, capped: false };
  }
}

export function createPxlSearchPanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-pxl-search";
  dom.setAttribute("role", "search");
  dom.setAttribute("aria-label", "Find and replace");

  const stored = view.state.field(searchUiStateField, false) ?? DEFAULT_UI_STATE;
  let ui: SearchUiState = { ...stored };

  // If CodeMirror populated a fresh selection query on open (and we have no stored rawSearch), hydrate from it.
  const initialCm = getSearchQuery(view.state);
  if (!ui.rawSearch && initialCm.search) {
    ui = { ...ui, rawSearch: initialCm.search };
  }

  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  let flashMessage: string | null = null;
  let internalSync = false;

  // Row 1: Find
  const findRow = document.createElement("div");
  findRow.className = "cm-pxl-search-row";

  const toggleReplaceBtn = document.createElement("button");
  toggleReplaceBtn.type = "button";
  toggleReplaceBtn.className = "cm-pxl-search-btn cm-pxl-search-chevron";
  toggleReplaceBtn.title = "Toggle Replace (Ctrl/⌘+H)";
  toggleReplaceBtn.setAttribute("aria-label", "Toggle replace");

  const findInput = document.createElement("input");
  findInput.type = "text";
  findInput.name = "search";
  findInput.placeholder = "Find…";
  findInput.setAttribute("aria-label", "Find");
  findInput.setAttribute("main-field", "true");
  findInput.autocomplete = "off";
  findInput.spellcheck = false;
  findInput.className = "cm-pxl-search-input";
  findInput.value = ui.rawSearch;

  const makeToggle = (label: string, title: string, onClick: () => void) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cm-pxl-search-toggle";
    btn.textContent = label;
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.addEventListener("click", () => {
      onClick();
      syncQuery(true);
      findInput.focus();
    });
    return btn;
  };

  const caseBtn = makeToggle("Aa", "Match case", () => {
    ui = { ...ui, caseSensitive: !ui.caseSensitive };
  });
  const wordBtn = makeToggle("W", "Match whole word", () => {
    ui = { ...ui, wholeWord: !ui.wholeWord };
  });
  const regexBtn = makeToggle(".*", "Use regular expression", () => {
    const next = !ui.regexp;
    ui = { ...ui, regexp: next, ignoreWhitespace: next ? false : ui.ignoreWhitespace };
  });
  const wsBtn = makeToggle("␣", "Ignore whitespace (e.g. for(int i=0) matches for (int i = 0))", () => {
    const next = !ui.ignoreWhitespace;
    ui = { ...ui, ignoreWhitespace: next, regexp: next ? false : ui.regexp };
  });

  const togglesWrap = document.createElement("div");
  togglesWrap.className = "cm-pxl-search-toggles";
  togglesWrap.append(caseBtn, wordBtn, regexBtn, wsBtn);

  const countEl = document.createElement("span");
  countEl.className = "cm-pxl-search-count";
  countEl.setAttribute("aria-live", "polite");

  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "cm-pxl-search-btn";
  prevBtn.textContent = "↑";
  prevBtn.title = "Previous match (Shift+Enter)";
  prevBtn.setAttribute("aria-label", "Previous match");
  prevBtn.addEventListener("click", () => {
    if (!prevBtn.disabled) findPrevious(view);
  });

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "cm-pxl-search-btn";
  nextBtn.textContent = "↓";
  nextBtn.title = "Next match (Enter)";
  nextBtn.setAttribute("aria-label", "Next match");
  nextBtn.addEventListener("click", () => {
    if (!nextBtn.disabled) findNext(view);
  });

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "cm-pxl-search-btn";
  closeBtn.textContent = "×";
  closeBtn.title = "Close (Esc)";
  closeBtn.setAttribute("aria-label", "Close search");
  closeBtn.addEventListener("click", () => {
    closeSearchPanel(view);
    view.focus();
  });

  const navWrap = document.createElement("div");
  navWrap.className = "cm-pxl-search-nav";
  navWrap.append(prevBtn, nextBtn, closeBtn);

  findRow.append(toggleReplaceBtn, findInput, togglesWrap, countEl, navWrap);

  // Row 2: Replace
  const replaceRow = document.createElement("div");
  replaceRow.className = "cm-pxl-search-row cm-pxl-replace-row";

  const spacer = document.createElement("span");
  spacer.className = "cm-pxl-search-spacer";
  spacer.setAttribute("aria-hidden", "true");

  const replaceInput = document.createElement("input");
  replaceInput.type = "text";
  replaceInput.name = "replace";
  replaceInput.placeholder = "Replace…";
  replaceInput.setAttribute("aria-label", "Replace");
  replaceInput.autocomplete = "off";
  replaceInput.spellcheck = false;
  replaceInput.className = "cm-pxl-search-input";
  replaceInput.value = ui.rawReplace;

  const replaceBtn = document.createElement("button");
  replaceBtn.type = "button";
  replaceBtn.className = "cm-pxl-search-action";
  replaceBtn.textContent = "Replace";
  replaceBtn.title = "Replace current match (Enter)";

  const replaceAllBtn = document.createElement("button");
  replaceAllBtn.type = "button";
  replaceAllBtn.className = "cm-pxl-search-action";
  replaceAllBtn.textContent = "Replace All";
  replaceAllBtn.title = "Replace all matches in this file (Ctrl/⌘+Enter)";

  const replaceActions = document.createElement("div");
  replaceActions.className = "cm-pxl-search-nav";
  replaceActions.append(replaceBtn, replaceAllBtn);

  replaceRow.append(spacer, replaceInput, replaceActions);
  dom.append(findRow, replaceRow);

  let currentQuery: SearchQuery = initialCm;
  let currentError: string | null = null;
  let lastTotal = 0;

  function showFlash(msg: string) {
    if (flashTimer) clearTimeout(flashTimer);
    flashMessage = msg;
    updateCount();
    flashTimer = setTimeout(() => {
      flashMessage = null;
      flashTimer = null;
      updateCount();
    }, 2200);
  }

  function buildCmQuery(): { query: SearchQuery; error: string | null } {
    if (!ui.rawSearch) {
      return {
        query: new SearchQuery({ search: "", replace: ui.rawReplace, caseSensitive: ui.caseSensitive, literal: true }),
        error: null,
      };
    }

    const built = buildSearchRegex(ui.rawSearch, {
      caseSensitive: ui.caseSensitive,
      wholeWord: ui.wholeWord,
      regexp: ui.regexp,
      ignoreWhitespace: ui.ignoreWhitespace,
    });

    if (built.error || !built.pattern) {
      return {
        query: new SearchQuery({ search: "", replace: ui.rawReplace, caseSensitive: ui.caseSensitive, literal: true }),
        error: built.error,
      };
    }

    // Use the exact pattern from buildSearchRegex with literal:true so Find, Count,
    // Replace, and Replace All agree 100% (including wholeWord with punctuation and ignoreWhitespace).
    const cmReplace = ui.regexp ? ui.rawReplace : ui.rawReplace.replace(/\$/g, "$$$$");
    return {
      query: new SearchQuery({
        search: built.pattern,
        replace: cmReplace,
        caseSensitive: ui.caseSensitive,
        wholeWord: false,
        regexp: true,
        literal: true,
      }),
      error: null,
    };
  }

  function doReplaceOne() {
    if (view.state.readOnly || !ui.rawSearch || currentError || lastTotal === 0) return;
    try {
      replaceNext(view);
    } catch {
      // Guard against any CodeMirror edge case.
    }
  }

  function doReplaceAll() {
    if (view.state.readOnly || !ui.rawSearch || currentError || lastTotal === 0) return;
    const { changes, error } = computeReplaceChanges(
      view.state.doc.toString(),
      ui.rawSearch,
      ui.rawReplace,
      {
        caseSensitive: ui.caseSensitive,
        wholeWord: ui.wholeWord,
        regexp: ui.regexp,
        ignoreWhitespace: ui.ignoreWhitespace,
      },
      MAX_REPLACE,
    );
    if (error || changes.length === 0) return;
    view.dispatch({
      changes,
      userEvent: "input.replace.all",
    });
    showFlash(`Replaced ${changes.length}`);
  }

  replaceBtn.addEventListener("click", doReplaceOne);
  replaceAllBtn.addEventListener("click", doReplaceAll);

  function updateToggleUI() {
    caseBtn.setAttribute("aria-pressed", String(ui.caseSensitive));
    wordBtn.setAttribute("aria-pressed", String(ui.wholeWord));
    regexBtn.setAttribute("aria-pressed", String(ui.regexp));
    wsBtn.setAttribute("aria-pressed", String(ui.ignoreWhitespace));

    const ro = view.state.readOnly;
    toggleReplaceBtn.style.display = ro ? "none" : "";
    const showReplace = !ro && ui.replaceOpen;
    replaceRow.style.display = showReplace ? "flex" : "none";
    toggleReplaceBtn.textContent = showReplace ? "▾" : "▸";
    toggleReplaceBtn.setAttribute("aria-expanded", String(showReplace));
  }

  function updateCount() {
    const canAct = Boolean(ui.rawSearch && !currentError);
    if (flashMessage) {
      countEl.textContent = flashMessage;
      countEl.title = "";
      countEl.dataset.state = "flash";
    } else if (currentError) {
      countEl.textContent = "Invalid regex";
      countEl.title = currentError;
      countEl.dataset.state = "error";
      lastTotal = 0;
    } else if (!ui.rawSearch) {
      countEl.textContent = "";
      countEl.title = "";
      countEl.dataset.state = "empty";
      lastTotal = 0;
    } else {
      const { current, total, capped } = countMatches(view, currentQuery);
      lastTotal = total;
      countEl.title = "";
      if (total === 0) {
        countEl.textContent = "No results";
        countEl.dataset.state = "none";
      } else {
        const totalStr = capped ? `${MAX_COUNT}+` : String(total);
        countEl.textContent = current > 0 ? `${current} / ${totalStr}` : `${totalStr} found`;
        countEl.dataset.state = "ok";
      }
    }

    const hasMatches = canAct && lastTotal > 0;
    prevBtn.disabled = !hasMatches;
    nextBtn.disabled = !hasMatches;
    replaceBtn.disabled = !hasMatches || view.state.readOnly;
    replaceAllBtn.disabled = !hasMatches || view.state.readOnly;
  }

  function syncQuery(jumpToMatch: boolean) {
    flashMessage = null;
    const built = buildCmQuery();
    currentQuery = built.query;
    currentError = built.error;
    internalSync = true;
    try {
      view.dispatch({
        effects: [setSearchQuery.of(currentQuery), setSearchUiEffect.of(ui)],
      });
    } finally {
      internalSync = false;
    }
    if (jumpToMatch && ui.rawSearch && !currentError && lastTotal > 0) {
      const { current } = countMatches(view, currentQuery);
      if (current === 0) findNext(view);
    }
  }

  toggleReplaceBtn.addEventListener("click", () => {
    ui = { ...ui, replaceOpen: !ui.replaceOpen };
    internalSync = true;
    try {
      view.dispatch({ effects: setSearchUiEffect.of({ replaceOpen: ui.replaceOpen }) });
    } finally {
      internalSync = false;
    }
    updateToggleUI();
    if (ui.replaceOpen) {
      replaceInput.focus();
      replaceInput.select();
    } else {
      findInput.focus();
    }
  });

  findInput.addEventListener("input", () => {
    ui = { ...ui, rawSearch: findInput.value };
    syncQuery(false);
  });

  replaceInput.addEventListener("input", () => {
    ui = { ...ui, rawReplace: replaceInput.value };
    syncQuery(false);
  });

  findInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (lastTotal === 0) return;
      if (e.shiftKey) findPrevious(view);
      else findNext(view);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeSearchPanel(view);
      view.focus();
    }
  });

  replaceInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) doReplaceAll();
      else doReplaceOne();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeSearchPanel(view);
      view.focus();
    }
  });

  updateToggleUI();
  if (ui.rawSearch) syncQuery(false);
  else updateCount();

  return {
    dom,
    top: true,
    mount() {
      findInput.focus();
      findInput.select();
    },
    destroy() {
      if (flashTimer) clearTimeout(flashTimer);
    },
    update(u: ViewUpdate) {
      let uiChanged = false;
      let externalRawSearchChanged = false;

      if (!internalSync) {
        for (const tr of u.transactions) {
          for (const e of tr.effects) {
            if (e.is(setSearchUiEffect)) {
              const prevSearch = ui.rawSearch;
              ui = { ...ui, ...e.value };
              if (ui.rawSearch !== findInput.value) findInput.value = ui.rawSearch;
              if (ui.rawReplace !== replaceInput.value) replaceInput.value = ui.rawReplace;
              uiChanged = true;
              if (ui.rawSearch !== prevSearch) externalRawSearchChanged = true;
            }
          }
        }
      }

      if (externalRawSearchChanged) {
        // Recompile SearchQuery for the externally injected selection text.
        const built = buildCmQuery();
        currentQuery = built.query;
        currentError = built.error;
        queueMicrotask(() => {
          internalSync = true;
          try {
            view.dispatch({ effects: setSearchQuery.of(currentQuery) });
          } finally {
            internalSync = false;
          }
        });
      }

      const readOnlyChanged = u.startState.readOnly !== u.state.readOnly;
      if (uiChanged || readOnlyChanged) {
        updateToggleUI();
      }
      if (u.docChanged || u.selectionSet || uiChanged || readOnlyChanged || internalSync) {
        updateCount();
      }
    },
  };
}
