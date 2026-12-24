import { useSyncExternalStore } from "react";

export const VIM_MODE_KEY = "pxl-ide:vim";
export const VIM_MODE_EVENT = "pxl:vim-mode";

const MAX_REPEAT_UNIT = 60;

export function parseVimMode(raw: string | null | undefined): boolean {
  return raw === "1" || raw === "true";
}

export function readVimMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return parseVimMode(window.localStorage.getItem(VIM_MODE_KEY));
  } catch {
    return false;
  }
}

export function setVimMode(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VIM_MODE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors (private mode / quota).
  }
  if (typeof document !== "undefined") {
    document.dispatchEvent(new CustomEvent(VIM_MODE_EVENT, { detail: { enabled } }));
  }
}

export function toggleVimMode(): boolean {
  const next = !readVimMode();
  setVimMode(next);
  return next;
}

export function subscribeVimMode(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  const onEvent = () => onChange();
  const onStorage = (e: StorageEvent) => {
    if (e.key === VIM_MODE_KEY || e.key === null) onChange();
  };
  document.addEventListener(VIM_MODE_EVENT, onEvent);
  window.addEventListener("storage", onStorage);
  return () => {
    document.removeEventListener(VIM_MODE_EVENT, onEvent);
    window.removeEventListener("storage", onStorage);
  };
}

export function useVimMode(): [boolean, (next: boolean) => void, () => void] {
  const enabled = useSyncExternalStore(subscribeVimMode, readVimMode, () => false);
  return [enabled, setVimMode, toggleVimMode];
}

function stripEdgeNewlines(s: string): string {
  return s.replace(/^\n+|\n+$/g, "");
}

function isExactRepeatOf(text: string, unit: string): boolean {
  if (!unit || text.length < unit.length) return false;
  if (text.length % unit.length !== 0) return false;
  return unit.repeat(text.length / unit.length) === text;
}

function isLinewiseRepeatOf(normText: string, normUnit: string): boolean {
  if (!normUnit) return false;
  const step = normUnit.length + 1;
  if ((normText.length + 1) % step !== 0) return false;
  const count = (normText.length + 1) / step;
  if (count < 2) return false;
  return Array.from({ length: count }, () => normUnit).join("\n") === normText;
}

function isSmallUnitRepeat(text: string): boolean {
  const maxLen = Math.min(MAX_REPEAT_UNIT - 1, Math.floor(text.length / 2));
  for (let len = 1; len <= maxLen; len++) {
    if (text.length % len === 0) {
      const unit = text.slice(0, len);
      if (unit.repeat(text.length / len) === text) return true;
    }
  }
  return false;
}

function isSmallLinewiseRepeat(normText: string): boolean {
  const maxLen = Math.min(MAX_REPEAT_UNIT - 1, Math.floor(normText.length / 2));
  for (let len = 1; len <= maxLen; len++) {
    const step = len + 1;
    if ((normText.length + 1) % step === 0) {
      const count = (normText.length + 1) / step;
      if (count >= 2) {
        const unit = normText.slice(0, len);
        if (Array.from({ length: count }, () => unit).join("\n") === normText) return true;
      }
    }
  }
  return false;
}

/**
 * Determines whether a large (>= 60 char) insertion made while Vim mode is active
 * is explained by an internal Vim operation (register put `p`/`3p`, buffer line copy
 * `:t`/`:co`, count-prefixed insert `20i...<Esc>`, or visual-block `I...<Esc>`).
 * Returns false for novel external code blobs so Contest Mode proctoring still flags them.
 */
export function isInternalVimBurst(
  inserted: string,
  opts: { registerTexts: readonly string[]; prevDoc: string },
): boolean {
  if (!inserted) return true;

  const normIns = stripEdgeNewlines(inserted);

  if (opts.prevDoc) {
    if (opts.prevDoc.includes(inserted)) return true;
    if (normIns.length > 0 && opts.prevDoc.includes(normIns)) return true;
  }

  for (const reg of opts.registerTexts) {
    if (!reg) continue;
    if (inserted === reg || isExactRepeatOf(inserted, reg)) return true;
    const normReg = stripEdgeNewlines(reg);
    if (!normReg) continue;
    if (normIns === normReg || isExactRepeatOf(normIns, normReg) || isLinewiseRepeatOf(normIns, normReg)) {
      return true;
    }
  }

  if (isSmallUnitRepeat(inserted)) return true;
  if (normIns.length > 0 && isSmallLinewiseRepeat(normIns)) return true;

  return false;
}
