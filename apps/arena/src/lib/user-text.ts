// Text members write that others read (coaching goals, notes, bios, messages).

// Direction marks (LRM, RLM, ALM), embeddings and overrides (LRE…RLO) and
// isolates (LRI…PDI). Pasted or typed in by some phone keyboards, an override
// shows the whole text reversed and a stray mark flips its punctuation; the
// page sets each text's direction itself (dir="auto"), so none are needed.
const DIRECTION_CONTROLS = /[‎‏؜‪-‮⁦-⁩]/g;

/** The text without invisible direction controls, trimmed. Used when saving and again when showing older rows. */
export const cleanText = (s: string) => s.replace(DIRECTION_CONTROLS, "").trim();

/** Quote member text inside an English sentence (a confirm dialog): isolated, so Arabic can't reorder the sentence. */
export const quoteText = (s: string) => `"⁨${cleanText(s)}⁩"`;
