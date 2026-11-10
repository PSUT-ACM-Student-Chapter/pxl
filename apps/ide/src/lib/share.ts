// Share links: the code, language and input packed into the URL's #hash
// (deflate + base64url), so nothing is stored on a server and the hash never
// leaves the browser. Works in browsers and Node 18+ (CompressionStream).

import { isLanguage, type Language } from "./ide";

export type Shared = { name: string; language: Language; code: string; input: string };

const toB64url = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64url = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** "#c=…" for a share link. */
export async function encodeShare(s: Shared) {
  const json = JSON.stringify({ n: s.name, l: s.language, c: s.code, i: s.input });
  return `c=${toB64url(await pipe(new TextEncoder().encode(json), new CompressionStream("deflate-raw")))}`;
}

/** The shared file in a "#c=…" hash, or null if there's none (or it's broken). */
export async function decodeShare(hash: string): Promise<Shared | null> {
  const m = hash.replace(/^#/, "").match(/(?:^|&)c=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try {
    const json = new TextDecoder().decode(await pipe(fromB64url(m[1]), new DecompressionStream("deflate-raw")));
    const o = JSON.parse(json) as { n?: unknown; l?: unknown; c?: unknown; i?: unknown };
    if (!isLanguage(o.l) || typeof o.c !== "string") return null;
    return { name: typeof o.n === "string" ? o.n.slice(0, 60) : "shared", language: o.l, code: o.c.slice(0, 100_000), input: typeof o.i === "string" ? o.i.slice(0, 100_000) : "" };
  } catch {
    return null;
  }
}
