// Flags offensive comments so they are held for an admin instead of being
// shown to the trainer. A word list can't catch everything (that's what the
// trainer's Report button is for), but it stops the obvious cases cold.
// Extend the lists freely: matching is on normalized whole words.

// English
const EN = [
  "fuck", "fucking", "fucker", "motherfucker", "fck", "fuk", "wtf", "stfu",
  "shit", "bullshit", "bitch", "bastard", "asshole", "ass", "dick", "dickhead", "cunt", "pussy",
  "whore", "slut", "retard", "retarded", "idiot", "moron", "stupid", "dumbass", "loser", "trash",
  "nigger", "nigga", "faggot", "fag",
];

// Arabic (incl. common Levantine/Jordanian insults)
const AR = [
  "كس", "كسمك", "كسختك", "كسامك", "شرموط", "شرموطه", "منيك", "منيوك", "نيك", "زب", "زبي", "عرص", "عرصه",
  "خرا", "خره", "قحبه", "متناك", "حمار", "حيوان", "كلب", "غبي", "تافه", "زق", "طيز", "يلعن", "انيك", "ابن الكلب",
];

// Franco / Arabizi spellings of the above
const FRANCO = [
  "kos", "kosomak", "kos omak", "kosomk", "kosokhtak", "sharmoota", "sharmota", "sharmouta", "manyak", "manyok",
  "neek", "nik", "zeb", "zebi", "ars", "a7a", "aha", "5ara", "khara", "kha5a", "2a7ba", "a7ba", "ahba",
  "metnak", "7mar", "hmar", "7ayawan", "kalb", "ghabi", "8abi", "tafeh", "tez", "teez", "yel3an", "yil3an",
];

const ARABIC_DIACRITICS = /[ً-ٰٟـ]/g; // tashkeel + tatweel

function normalize(text: string) {
  return (
    text
      .toLowerCase()
      .normalize("NFKC")
      .replace(ARABIC_DIACRITICS, "")
      .replace(/[أإآٱ]/g, "ا")
      .replace(/ى/g, "ي")
      .replace(/ة/g, "ه")
      .replace(/ؤ/g, "و")
      .replace(/ئ/g, "ي")
      // Leetspeak for Latin words. Franco digits (2, 3, 5, 7, 8) are left
      // alone because they are letters in Arabizi and appear in the list.
      .replace(/0/g, "o")
      .replace(/1/g, "i")
      .replace(/4/g, "a")
      .replace(/@/g, "a")
      .replace(/\$/g, "s")
      // "fuuuuck" → "fuck", "شررررموط" → "شرموط"
      .replace(/(\p{L})\1{2,}/gu, "$1")
  );
}

// "f.u.c.k" / "f u c k" → "fuck": collapse runs of single letters split by punctuation or spaces.
function joinSpacedLetters(text: string) {
  return text.replace(/(?:^|\s)((?:\p{L}[\s.\-_*]){2,}\p{L})(?=\s|$)/gu, (m, run: string) => " " + run.replace(/[\s.\-_*]/g, ""));
}

// Arabic words often carry attached prefixes: و (and), ف, ب, ل, ال (the).
const AR_PREFIX = /^(?:وال|بال|فال|لل|ال|و|ف|ب|ل)(?=\p{L}{2,})/u;

const SINGLE = new Set([...EN, ...AR, ...FRANCO].filter((w) => !w.includes(" ")).map(normalize));
const PHRASES = [...EN, ...AR, ...FRANCO].filter((w) => w.includes(" ")).map(normalize);

/** True if the comment contains a word from the offensive lists. */
export function isOffensive(...comments: (string | null | undefined)[]) {
  for (const raw of comments) {
    if (!raw) continue;
    const text = joinSpacedLetters(normalize(raw));
    if (PHRASES.some((p) => text.includes(p))) return true;
    const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    for (const w of words) {
      if (SINGLE.has(w) || SINGLE.has(w.replace(AR_PREFIX, ""))) return true;
    }
  }
  return false;
}
