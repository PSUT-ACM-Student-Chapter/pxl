// Links between PXL Arena and the standalone PXL IDE (ide.psutacm.com), plus
// detecting /ide/s/<token> links inside lectures and coach feedback so they can
// render as embedded code cards.

import type { Language } from "./ide";

export const PUBLIC_IDE_URL = (process.env.NEXT_PUBLIC_IDE_URL ?? "https://ide.psutacm.com").replace(/\/+$/, "");

const toB64url = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

async function deflateRaw(bytes: Uint8Array) {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** Build a standalone ide.psutacm.com/#c=… link that opens a copy of this file with zero login. */
export async function publicIdeUrl(file: { name: string; language: Language; code: string; input?: string }, base = PUBLIC_IDE_URL) {
  const json = JSON.stringify({ n: file.name.slice(0, 60), l: file.language, c: file.code.slice(0, 100_000), i: (file.input ?? "").slice(0, 100_000) });
  const hash = `c=${toB64url(await deflateRaw(new TextEncoder().encode(json)))}`;
  return `${base}/#${hash}`;
}

const SHARE_RE = /\/ide\/s\/([A-Za-z0-9_-]{16})(?![A-Za-z0-9_-])/g;

/** Every unique /ide/s/<token> share token mentioned in the given strings, in order of appearance. */
export function extractShareTokens(...texts: (string | null | undefined)[]) {
  const seen = new Set<string>();
  for (const t of texts) {
    if (!t) continue;
    for (const m of t.matchAll(SHARE_RE)) seen.add(m[1]);
  }
  return [...seen];
}
