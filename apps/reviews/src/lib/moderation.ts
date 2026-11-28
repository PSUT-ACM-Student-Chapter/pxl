// Flags offensive comments so they are held for an admin instead of being
// shown to the trainer. Layers:
//   1. Clean-up: strip invisible/bidi characters, diacritics, tatweel; fold
//      lookalike letters (Cyrillic/Greek/fullwidth/"math" fonts) and Arabic
//      letter variants.
//   2. Try several readings of each word: as typed, elongation squeezed,
//      leetspeak decoded, Franco digits spelled out, reversed, with attached
//      prefixes/suffixes removed, and spaced/dotted letters joined.
//   3. Match against the English `obscenity` dataset and our own English,
//      Arabic and Franco lists (src/lib/moderation-words.ts).
// A word list can never catch everything — the trainer's Report button and
// the admin inbox cover what slips through.

import { RegExpMatcher, englishDataset, englishRecommendedTransformers } from "obscenity";
import {
  ALLOW,
  AR_EXACT,
  AR_SWAP_EXCLUDE,
  AR_SWAPS,
  EN_ANIMAL_CUES,
  EN_ANIMALS,
  EN_CONTEXT_NOUNS,
  SPELLED_ONLY,
  THREAT_PATTERNS,
  AR_PHRASES,
  AR_STEMS,
  EN_EXACT,
  EN_PHRASES,
  FRANCO_EXACT,
  FRANCO_PHRASES,
  FRANCO_STEMS,
} from "./moderation-words";

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

// Lookalikes NFKC doesn't fold (other scripts that resemble Latin letters).
const CONFUSABLES: Record<string, string> = {
  а: "a", в: "b", е: "e", ё: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x",
  і: "i", ї: "i", ј: "j", ѕ: "s", ԁ: "d", ӏ: "l", һ: "h", ԛ: "q", ԝ: "w", ү: "y", ɡ: "g",
  α: "a", β: "b", ε: "e", η: "n", ι: "i", κ: "k", μ: "u", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x",
  ω: "w", ϲ: "c", ƒ: "f", "¢": "c", ß: "ss", ø: "o", æ: "ae", œ: "oe", ł: "l", đ: "d", ħ: "h", ı: "i",
  ф: "f", ɓ: "b", ƙ: "k", ɗ: "d", ƴ: "y", ʋ: "v", ɦ: "h", ʜ: "h", ɴ: "n", ʀ: "r", ꜱ: "s", ᴄ: "c", ᴋ: "k",
  // Armenian
  օ: "o", ս: "u", հ: "h", ո: "n", ա: "w", ք: "p", զ: "q", ց: "g", ւ: "l",
};

// Scholarly / chat transliteration of Arabic, applied before accents are
// stripped: "ġabi" → "ghabi", "ḥmār" → "hmar", "ʿars" → "ars".
const TRANSLIT: Record<string, string> = {
  ġ: "gh", Ġ: "gh", ḥ: "7", Ḥ: "7", ḫ: "kh", ẖ: "kh", ṣ: "s", ṭ: "t", ḍ: "d", ẓ: "z", š: "sh", Š: "sh", ǧ: "j", ž: "zh",
  ʿ: "", ʾ: "", "ʼ": "", "ʻ": "",
};

// Franco digits that sneak into Arabic-script words: "7مار" → "حمار".
const DIGIT_TO_ARABIC: Record<string, string> = { "2": "ا", "3": "ع", "5": "خ", "6": "ط", "7": "ح", "8": "غ", "9": "ق" };

const ARABIC_FOLD: Record<string, string> = {
  ى: "ي", ی: "ي", ې: "ي", ے: "ي", ة: "ه", ۀ: "ه", ہ: "ه", ھ: "ه", ۃ: "ه", ک: "ك", گ: "ك", ڪ: "ك", ٱ: "ا",
  ڤ: "ف", پ: "ب", چ: "ج", ژ: "ز", ڨ: "ق",
};

const LEET: Record<string, string> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "9": "g",
  "@": "a", $: "s", "!": "i", "|": "l", "+": "t", "€": "e", "£": "l",
};

const MASK = /[*#%_.\-~^"'`•·]/;
const MASK_G = new RegExp(MASK.source, "gu");
const MASK_SPLIT = new RegExp(`(${MASK.source}+)`, "u");
const MASK_U = new RegExp(MASK.source, "u");
const WORD = /[\p{L}\p{N}@$!|+€£]+/gu;

/** Base clean-up applied before anything else. */
export function normalize(text: string) {
  return (
    text
      // Flag-emoji letters 🇦–🇿 → a–z.
      .replace(/[\u{1F1E6}-\u{1F1FF}]/gu, (c) => String.fromCharCode(c.codePointAt(0)! - 0x1f1e6 + 97))
      .normalize("NFKC") // fullwidth, math alphanumerics, circled letters, ligatures, Arabic presentation forms
      .replace(/[ġĠḥḤḫẖṣṭḍẓšŠǧžʿʾʼʻ]/g, (c) => TRANSLIT[c] ?? c)
      .normalize("NFD")
      .replace(/\p{M}/gu, "") // accents, Arabic harakat, hamza marks (أ إ آ ؤ ئ → ا ا ا و ي)
      .replace(/[\p{Cf}ـᅟᅠㅤﾠ]/gu, "") // zero-width, bidi controls, tatweel, fillers
      .toLowerCase()
      .replace(/[\s\S]/gu, (c) => CONFUSABLES[c] ?? ARABIC_FOLD[c] ?? c)
  );
}

/** "fuuuuck" → "fuuck" (max) and "fuck" (min). */
function squeezes(word: string) {
  return [word.replace(/(.)\1{2,}/gu, "$1$1"), word.replace(/(.)\1+/gu, "$1")];
}

/** Every way to read each repeated letter as single or double: "nniiggeerr" → … "nigger", "niger", … */
function squeezeCombos(word: string) {
  const runs = [...word.matchAll(/(.)\1*/gu)].map((m) => m[0]);
  const doubles = runs.filter((r) => r.length > 1).length;
  if (doubles < 2 || doubles > 8) return [];
  let out = [""];
  for (const r of runs) {
    const ch = r[0];
    out = r.length > 1 ? out.flatMap((o) => [o + ch, o + ch + ch]) : out.map((o) => o + ch);
  }
  return out;
}

function leet(word: string) {
  return word.replace(/[013457890@$!|+€£]/g, (c) => LEET[c] ?? c);
}

// Leetspeak that doesn't clash with Franco (2 3 5 6 7 8 9 are Arabic letters
// there): "7m4r4" → "7mara", "y47m4r" → "ya7mar".
function leetKeepFranco(word: string) {
  return word.replace(/[014@$!|]/g, (c) => LEET[c] ?? c);
}

// Franco: spell digits out the way Arabizi readers do.
function francoSpelled(word: string) {
  return word.replace(/7/g, "h").replace(/5/g, "kh").replace(/8/g, "gh").replace(/9/g, "q").replace(/6/g, "t").replace(/[23]/g, "a");
}

// Consonant skeleton for fuzzy Franco stems: "sharmouuuta" → "shrmt".
function skeleton(word: string) {
  return francoSpelled(word)
    .replace(/kh/g, "x")
    .replace(/gh/g, "g")
    .replace(/[aeiouyw2-9]/g, "")
    .replace(/(.)\1+/g, "$1");
}

// "هال" is Levantine "this" (هالحمار); "يا" is the vocative (ياحمار).
const AR_PREFIX = /^(?:وهال|هال|وال|بال|فال|كال|لل|ال|يا|و|ف|ب|ل)(?=\p{L}{2,})/u;
const AR_SUFFIX = /(?:كم|كو|هم|ها|ك|ي|ه)$/u;
const FRANCO_PREFIX = /^(?:ya|el|il|al)(?=[\p{L}\p{N}]{3,})/u;
const FRANCO_SUFFIX = /(?:ak|ek|ik|ok|ha|kom)$/u;
const EN_SUFFIX = /(?:ing|ers|er|es|ed|s|y)$/;

const isArabic = (w: string) => /\p{Script=Arabic}/u.test(w);

// ---------------------------------------------------------------------------
// Dictionaries (normalized once)
// ---------------------------------------------------------------------------

const set = (words: string[]) => new Set(words.map(normalize));
const EN = set(EN_EXACT);
const AR = set(AR_EXACT);
const FR = set(FRANCO_EXACT);
const FR_SPELLED = new Set([...FR].map(francoSpelled));
const AR_STEM_LIST = AR_STEMS.map(normalize);
const FR_SKELETONS = FRANCO_STEMS.map(skeleton).filter((s) => s.length >= 4);
const PHRASES = [...EN_PHRASES, ...AR_PHRASES, ...FRANCO_PHRASES].map((p) =>
  normalize(p).replace(/[^\p{L}\p{N}]+/gu, " ").trim(),
);
const PHRASES_JOINED = PHRASES.map((p) => p.replace(/ /g, ""));
const ALLOWED = set(ALLOW);
const SPELLED = set(SPELLED_ONLY);

// One-letter dodge swaps of every Arabic word: "صافل" for سافل, "ظفت" for زفت.
const AR_SWAPPED = (() => {
  const out = new Set<string>();
  const exclude = set(AR_SWAP_EXCLUDE);
  for (const w of AR) {
    for (const [a, b] of AR_SWAPS) {
      for (const [from, to] of [[a, b], [b, a]]) {
        for (let i = 0; i < w.length; i++) {
          if (w[i] !== from) continue;
          const v = w.slice(0, i) + to + w.slice(i + 1);
          if (!exclude.has(v) && !AR.has(v)) out.add(v);
        }
      }
    }
  }
  return out;
})();

const THREATS = THREAT_PATTERNS.map((p) => new RegExp(p, "u"));

// Mixed-script words ("ghabي", "bطلعلك"): read Arabic letters as Franco and
// Latin letters as Arabic, then check both readings.
const AR_TO_FRANCO: Record<string, string> = {
  ا: "a", ب: "b", ت: "t", ث: "th", ج: "j", ح: "7", خ: "5", د: "d", ذ: "th", ر: "r", ز: "z", س: "s", ش: "sh",
  ص: "s", ض: "d", ط: "6", ظ: "z", ع: "3", غ: "gh", ف: "f", ق: "q", ك: "k", ل: "l", م: "m", ن: "n", ه: "h",
  و: "o", ي: "i", ء: "2",
};
const FRANCO_TO_AR: [RegExp, string][] = [
  [/sh|ch/g, "ش"], [/kh|5/g, "خ"], [/gh|8/g, "غ"], [/th/g, "ث"], [/7/g, "ح"], [/3/g, "ع"], [/2/g, "ء"],
  [/6/g, "ط"], [/9|q/g, "ق"], [/b|p/g, "ب"], [/t/g, "ت"], [/j|g/g, "ج"], [/d/g, "د"], [/r/g, "ر"], [/z/g, "ز"],
  [/s|c/g, "س"], [/f|v/g, "ف"], [/k/g, "ك"], [/l/g, "ل"], [/m/g, "م"], [/n/g, "ن"], [/h/g, "ه"], [/w/g, "و"],
  [/y/g, "ي"],
];
function toFranco(text: string) {
  return text.replace(/\p{Script=Arabic}/gu, (c) => AR_TO_FRANCO[c] ?? "");
}
const FRANCO_WORDS: Record<string, string> = {
  allah: "الله", ya: "يا", enta: "انت", inta: "انت", enti: "انتي", ibn: "ابن", ebn: "ابن", la: "لا", el: "ال",
  w: "و", ro7: "روح", roh: "روح",
};
function toArabic(text: string, vowels: boolean) {
  let out = text.toLowerCase().replace(/[a-z0-9]+/g, (w) => FRANCO_WORDS[w] ?? w);
  for (const [re, ar] of FRANCO_TO_AR) out = out.replace(re, ar);
  return vowels ? out.replace(/aa|a/g, "ا").replace(/ee|ii|i|e/g, "ي").replace(/oo|uu|ou|o|u/g, "و") : out.replace(/[aeiou]/g, "");
}

const ANIMAL_INSULT = new RegExp(
  `(?:^| )(?:${EN_ANIMAL_CUES.join("|")}) (?:${[...EN_ANIMALS, ...EN_CONTEXT_NOUNS].join("|")})s?(?: |$)` +
    `|(?:^| )(?:${EN_ANIMALS.join("|")}) of a(?: |$)|^(?:${EN_CONTEXT_NOUNS.join("|")}) `,
  "u",
);
const ALL_EXACT = [...EN, ...AR, ...FR, ...set(SPELLED_ONLY)].filter((w) => w.length >= 4);
// "dduummbbaassss" squeezes to "dumbas": keep squeezed dictionary forms too,
// but only long ones so "ass" → "as" can't match the word "as".
const SQUEEZED = new Set([...EN, ...FR].map((w) => squeezes(w)[1]).filter((w) => w.length >= 5));

const built = englishDataset.build();
const english = new RegExpMatcher({
  ...built,
  whitelistedTerms: [...(built.whitelistedTerms ?? []), ...ALLOWED],
  ...englishRecommendedTransformers,
});

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

/** Set lookups only — used where we try many candidates (masks, spelled-out runs). */
function quickHit(w: string, deliberate = false) {
  if (deliberate && SPELLED.has(w.replace(/^(?:ya|يا)/u, ""))) return true;
  if (ALLOWED.has(w)) return false;
  if (isArabic(w)) return wordHits(w); // the Arabic path is already cheap
  for (const c of [w, leet(w), leetKeepFranco(w), francoSpelled(w)]) {
    if (EN.has(c) || FR.has(c) || AR.has(c) || FR_SPELLED.has(c) || SQUEEZED.has(squeezes(c)[1])) return true;
  }
  return false;
}

function wordHits(word: string, useEnglishDataset = true): boolean {
  if (!word || ALLOWED.has(word)) return false;

  if (isArabic(word)) {
    const toAr = (q: boolean) =>
      word.replace(/[2356789]/g, (d) => (q && d === "2" ? "ق" : (DIGIT_TO_ARABIC[d] ?? d))).replace(/[^\p{Script=Arabic}]/gu, "");
    for (const w of new Set([...squeezes(toAr(false)), ...squeezes(toAr(true))])) {
      const bare = w.replace(AR_PREFIX, "");
      for (const c of [w, bare, bare.replace(AR_SUFFIX, ""), w.replace(AR_SUFFIX, "")]) {
        if (AR.has(c) || AR_SWAPPED.has(c)) return true;
      }
      if (AR_STEM_LIST.some((s) => w.includes(s))) return true;
    }
    return false;
  }

  const forms = new Set<string>();
  for (const w of [word, ...squeezes(word)]) {
    for (const v of [w, leet(w), leetKeepFranco(w)]) {
      for (const x of [v, ...squeezes(v)]) {
        forms.add(x);
        forms.add(francoSpelled(x));
      }
    }
  }
  // Single-or-double readings only go against our exact lists: run through the
  // English dataset they turn "assessment" into "assesment" → "ass".
  for (const combo of squeezeCombos(leet(word))) {
    if (EN.has(combo) || FR.has(combo)) return true;
  }
  for (const w of forms) {
    if (ALLOWED.has(w)) return false;
    const bare = w.replace(FRANCO_PREFIX, "");
    for (const c of [w, bare, w.replace(EN_SUFFIX, ""), bare.replace(FRANCO_SUFFIX, "")]) {
      if (EN.has(c) || FR.has(c) || FR_SPELLED.has(c) || SQUEEZED.has(squeezes(c)[1])) return true;
    }
    if (useEnglishDataset && /^[a-z]+$/.test(w) && english.hasMatch(w)) return true;
    const sk = skeleton(w);
    if (FR_SKELETONS.some((s) => sk.includes(s))) return true;
  }
  return false;
}

/** "f*ck", "sh#t", "ك*س" — treat mask characters as 1–3 hidden letters. */
function maskedHit(chunk: string): boolean {
  // "fxck", "shxt": an x standing in for a vowel.
  if (/^[b-df-hj-np-tv-z]*x[b-df-hj-np-tv-z]*$/.test(chunk) && chunk.length >= 4) {
    return [..."aeiou"].some((v) => {
      const w = chunk.replace("x", v);
      return quickHit(w, true) || english.hasMatch(w);
    });
  }
  if (!MASK.test(chunk)) return false;
  const letters = chunk.replace(MASK_G, "");
  if (letters.length < 2) return false;
  const pattern = new RegExp(
    "^" + chunk.split(MASK_SPLIT).map((part) =>
      MASK.test(part) ? "[\\p{L}]{1,3}" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    ).join("") + "$",
    "u",
  );
  if (ALL_EXACT.some((w) => pattern.test(w))) return true;
  // One or two hidden letters: try every letter ("fuc*ing", "ال*لب").
  const holes = chunk.match(MASK_G) ?? [];
  if (holes.length > 2) return false;
  const arabic = /\p{Script=Arabic}/u.test(chunk);
  const alphabet = arabic ? "ابتثجحخدذرزسشصضطظعغفقكلمنهوي" : "abcdefghijklmnopqrstuvwxyz";
  if ([...chunk].length > 24) return false;
  const fill = (s: string): boolean => {
    const at = s.search(MASK_U);
    if (at < 0) return quickHit(s, true) || (!arabic && english.hasMatch(s));
    return [...alphabet].some((c) => fill(s.slice(0, at) + c + s.slice(at + 1)));
  };
  return fill(chunk);
}

/**
 * Words written letter-by-letter: "f u c k", "f.u.c.k", "ك س م ك", "b ! t c h".
 * Returns every contiguous sub-run, so "a w h o r e" also yields "whore".
 */
function joinedSpelledWords(text: string) {
  const out = new Set<string>();
  for (const letter of ["[\\p{L}\\p{N}]", "[\\p{L}\\p{N}@$!]"]) {
    const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])((?:${letter}[^\\p{L}\\p{N}]{1,3}){2,}${letter})(?=$|[^\\p{L}\\p{N}])`, "gu");
    for (const m of text.matchAll(re)) {
      const parts = m[1].split(letter.includes("@") ? /[^\p{L}\p{N}@$!]+/u : /[^\p{L}\p{N}]+/u).filter(Boolean);
      if (!parts.every((p) => [...p].length === 1)) continue;
      // Sub-runs up to 16 letters long, so a wall of single letters stays cheap.
      for (let a = 0; a < parts.length; a++) {
        for (let b = a + 2; b <= Math.min(parts.length, a + 16); b++) out.add(parts.slice(a, b).join(""));
      }
    }
  }
  return [...out];
}

/** True if any comment contains offensive language. */
export function isOffensive(...comments: (string | null | undefined)[]): boolean {
  for (const raw of comments) {
    if (!raw) continue;
    if (check(raw)) return true;
    // Invisible characters used as word separators: "يا​خول​يا" → "يا خول يا".
    if (/[\p{Cf}]/u.test(raw) && check(raw.replace(/\p{Cf}+/gu, " "))) return true;
    const n = normalize(raw);
    // Franco digits inside Arabic text, for phrases/threats: "ا2طع لسانك" → "اقطع لسانك".
    if (/\p{Script=Arabic}/u.test(n) && /[2356789]/.test(n)) {
      for (const q of [false, true]) {
        const t = n.replace(/[2356789]/g, (d) => (q && d === "2" ? "ق" : (DIGIT_TO_ARABIC[d] ?? d)));
        if (phraseHit(t)) return true;
      }
    }
    if (/\p{Script=Arabic}/u.test(n) && /[a-z]/.test(n)) {
      // Words that mix both scripts ("ghabي", "bطلعلك") get a full check in
      // each reading. Only those words are converted, so ordinary Franco
      // words ("zaki", "nike") aren't turned into Arabic look-alikes.
      const isMixed = (t: string) => /\p{Script=Arabic}/u.test(t) && /[a-z0-9]/.test(t);
      const convert = (f: (t: string) => string) => n.split(/(\s+)/).map((t) => (isMixed(t) ? f(t) : t)).join("");
      if (check(convert(toFranco)) || check(convert((t) => toArabic(t, false))) || check(convert((t) => toArabic(t, true)))) {
        return true;
      }
      // Whole-sentence readings, for phrases and threats only ("allah la yوفقك").
      for (const t of [toFranco(n), toArabic(n, false), toArabic(n, true), toArabic(n.replace(/2/g, "q"), false)]) {
        if (phraseHit(t)) return true;
      }
    }
  }
  return false;
}

function spacedForm(text: string) {
  return text.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const PHRASE_PAIRS = PHRASES.map((p) => [` ${p} `, ` ${p.replace(/(.)\1+/gu, "$1")} `] as const);

/** Phrase-level checks only: threats, harm-wishes, multi-word insults. */
function phraseHit(text: string) {
  const spaced = spacedForm(text);
  const spacedMin = spaced.replace(/(.)\1+/gu, "$1");
  if (ANIMAL_INSULT.test(spaced) || THREATS.some((re) => re.test(spaced) || re.test(spacedMin))) return true;
  const padded = ` ${spaced} `;
  const paddedMin = ` ${spacedMin} `;
  return PHRASE_PAIRS.some(([p, pMin]) => padded.includes(p) || paddedMin.includes(pMin));
}

function check(raw: string): boolean {
  {
    // Franco apostrophe conventions: 3' / '3 = غ, 6' = ظ, 9' = ض.
    const text = normalize(raw).replace(/3'|'3/g, "gh").replace(/6'/g, "z").replace(/9'/g, "d");
    const spaced = spacedForm(text);

    // English profanity (handles its own leet/confusables/embedding).
    const joined = joinedSpelledWords(text);
    if (english.hasMatch(text) || english.hasMatch(leet(text))) return true;
    for (const candidate of joined) {
      if (quickHit(candidate, true) || english.hasMatch(candidate)) return true;
    }

    // Phrases, both "kos omak" and "kosomak".
    const squashed = spaced.replace(/ /g, "");
    if (phraseHit(text)) return true;
    if (PHRASES_JOINED.some((p) => p.length >= 6 && squashed.includes(p))) return true;

    // Masked words: split on whitespace only, so "f*ck" stays one chunk.
    for (const chunk of new Set(text.split(/\s+/))) {
      if (maskedHit(chunk.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}*#]+$/gu, ""))) return true;
    }

    // Word by word, plus adjacent pairs ("kos omak" → "kosomak", "كس امك" → "كسامك").
    const rawWords = text.match(WORD) ?? [];
    const words = [
      ...new Set([
        ...rawWords,
        ...rawWords.map((w) => w.replace(/^[!|+]+|[!|+]+$/g, "")),
        ...rawWords.map((w) => w.replace(/[!|+]+$/g, "")),
        ...(text.match(/[\p{L}\p{N}]+/gu) ?? []),
      ]),
    ].filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (wordHits(w)) return true;
      // Reversed words ("kcuf") only against our exact lists: the English
      // dataset matches substrings, and "explanation" reversed contains "anal".
      if (!isArabic(w) && w.length >= 4 && quickHit([...w].reverse().join(""))) return true;
      // Pairs only for Arabic/Franco phrases ("kos omak"); English words glued
      // together create false hits ("the" + "analysis").
      if (i + 1 < words.length && wordHits(w + words[i + 1], false)) return true;
    }
  }
  return false;
}
