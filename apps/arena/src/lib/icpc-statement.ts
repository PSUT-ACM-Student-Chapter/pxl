// Zero-dependency structured ICPC problem statement extractor & XSS-safe renderer.
// Supports Polygon problem-properties.json, LaTeX (.tex), and allowlist-sanitized HTML statements
// for both PXL IDE's native reader and Printable Contest Packets.

export type IcpcProblemStatement = {
  format: "polygon-json" | "latex" | "html";
  title?: string;
  legend?: string;
  input?: string;
  output?: string;
  interaction?: string;
  scoring?: string;
  notes?: string;
  /** Strictly allowlist-sanitized HTML body when extracted from a pre-rendered HTML statement. */
  html?: string;
  /** Optional validated data URIs for referenced images, keyed by lowercase basename. */
  images?: Record<string, string>;
};

const SAFE_IMAGE_DATA_URI_RE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;

const ALLOWED_HTML_TAGS = new Set([
  "p",
  "div",
  "span",
  "br",
  "hr",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "sub",
  "sup",
  "code",
  "pre",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "img",
]);

const VOID_HTML_TAGS = new Set(["br", "hr", "img"]);

const LATEX_SYMBOLS: Record<string, string> = {
  "\\le": "≤",
  "\\leq": "≤",
  "\\leqslant": "≤",
  "\\ge": "≥",
  "\\geq": "≥",
  "\\geqslant": "≥",
  "\\ne": "≠",
  "\\neq": "≠",
  "\\approx": "≈",
  "\\equiv": "≡",
  "\\sim": "∼",
  "\\times": "×",
  "\\cdot": "·",
  "\\div": "÷",
  "\\pm": "±",
  "\\mp": "∓",
  "\\dots": "…",
  "\\ldots": "…",
  "\\cdots": "⋯",
  "\\vdots": "⋮",
  "\\infty": "∞",
  "\\sum": "∑",
  "\\prod": "∏",
  "\\int": "∫",
  "\\to": "→",
  "\\rightarrow": "→",
  "\\leftarrow": "←",
  "\\leftrightarrow": "↔",
  "\\Rightarrow": "⇒",
  "\\Leftarrow": "⇐",
  "\\Leftrightarrow": "⇔",
  "\\iff": "⇔",
  "\\in": "∈",
  "\\notin": "∉",
  "\\subset": "⊂",
  "\\subseteq": "⊆",
  "\\supset": "⊃",
  "\\supseteq": "⊇",
  "\\cup": "∪",
  "\\cap": "∩",
  "\\emptyset": "∅",
  "\\varnothing": "∅",
  "\\forall": "∀",
  "\\exists": "∃",
  "\\neg": "¬",
  "\\land": "∧",
  "\\lor": "∨",
  "\\oplus": "⊕",
  "\\lfloor": "⌊",
  "\\rfloor": "⌋",
  "\\lceil": "⌈",
  "\\rceil": "⌉",
  "\\langle": "⟨",
  "\\rangle": "⟩",
  "\\alpha": "α",
  "\\beta": "β",
  "\\gamma": "γ",
  "\\delta": "δ",
  "\\epsilon": "ε",
  "\\varepsilon": "ε",
  "\\theta": "θ",
  "\\lambda": "λ",
  "\\mu": "μ",
  "\\pi": "π",
  "\\sigma": "σ",
  "\\tau": "τ",
  "\\phi": "φ",
  "\\varphi": "φ",
  "\\omega": "ω",
  "\\Delta": "Δ",
  "\\Sigma": "Σ",
  "\\Omega": "Ω",
  "\\Pi": "Π",
  "\\bmod": " mod ",
  "\\mod": " mod ",
  "\\quad": "  ",
  "\\qquad": "    ",
  "\\,": " ",
  "\\;": " ",
  "\\:": " ",
  "\\%": "%",
  "\\$": "$",
  "\\_": "_",
  "\\{": "{",
  "\\}": "}",
  "\\#": "#",
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Validate an image map so only strict base64 image data URIs survive. */
export function sanitizeStatementImages(
  images: Record<string, unknown> | undefined,
): Record<string, string> | undefined {
  if (!images || typeof images !== "object") return undefined;
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(images)) {
    const key = k.trim().toLowerCase();
    if (key && typeof v === "string" && SAFE_IMAGE_DATA_URI_RE.test(v)) {
      clean[key] = v;
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".gif"] as const;

/** Resolve a LaTeX or HTML image reference against `safeImages`, supporting extensionless stems (e.g. `fig1` -> `fig1.png`). */
export function resolveStatementImage(
  rawPath: string,
  safeImages: Record<string, string> | undefined,
): { src: string; alt: string } | null {
  if (!safeImages) return null;
  const cleaned = rawPath.trim().replace(/[?#].*$/, "").replace(/^\.\/+/, "");
  const base = cleaned.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (!base) return null;
  if (Object.hasOwn(safeImages, base) && safeImages[base]) return { src: safeImages[base], alt: base };
  for (const ext of IMAGE_EXTENSIONS) {
    const candidate = `${base}${ext}`;
    if (Object.hasOwn(safeImages, candidate) && safeImages[candidate]) {
      return { src: safeImages[candidate], alt: candidate };
    }
  }
  const stem = base.replace(/\.[a-z0-9]+$/i, "");
  if (stem && stem !== base) {
    for (const ext of IMAGE_EXTENSIONS) {
      const candidate = `${stem}${ext}`;
      if (Object.hasOwn(safeImages, candidate) && safeImages[candidate]) {
        return { src: safeImages[candidate], alt: candidate };
      }
    }
  }
  return null;
}

/** Validate and re-sanitize any parsed `IcpcProblemStatement` (including untrusted `statement.json`). */
export function sanitizeIcpcProblemStatement(raw: unknown): IcpcProblemStatement | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const fmt = obj.format;
  if (fmt !== "polygon-json" && fmt !== "latex" && fmt !== "html") return null;

  const str = (key: string) => (typeof obj[key] === "string" && obj[key].trim() ? obj[key].trim() : undefined);
  const images = sanitizeStatementImages(obj.images as Record<string, unknown> | undefined);

  if (fmt === "html") {
    const rawHtml = str("html");
    if (!rawHtml) return null;
    const html = sanitizeStatementHtml(rawHtml, images);
    return html ? { format: "html", title: str("title"), html } : null;
  }

  const stmt: IcpcProblemStatement = {
    format: fmt,
    title: str("title"),
    legend: str("legend"),
    input: str("input"),
    output: str("output"),
    interaction: str("interaction"),
    scoring: str("scoring"),
    notes: str("notes"),
    ...(images ? { images } : {}),
  };
  if (!stmt.legend && !stmt.input && !stmt.output && !stmt.interaction && !stmt.notes) return null;
  return stmt;
}

/** Extract brace-balanced argument starting at `openIdx` (which points to `{`). */
function readBraceGroup(str: string, openIdx: number): { content: string; endIdx: number } | null {
  if (str[openIdx] !== "{") return null;
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    if (str[i] === "\\" && i + 1 < str.length) {
      i++;
      continue;
    }
    if (str[i] === "{") depth++;
    else if (str[i] === "}") {
      depth--;
      if (depth === 0) {
        return { content: str.slice(openIdx + 1, i), endIdx: i };
      }
    }
  }
  return null;
}

/** Replace single-argument LaTeX commands like `\textbf{foo}` safely with balanced braces. */
function replaceUnaryCommand(input: string, cmd: string, wrap: (inner: string) => string): string {
  const needle = `\\${cmd}{`;
  let out = "";
  let i = 0;
  while (i < input.length) {
    const idx = input.indexOf(needle, i);
    if (idx === -1) {
      out += input.slice(i);
      break;
    }
    out += input.slice(i, idx);
    const group = readBraceGroup(input, idx + needle.length - 1);
    if (!group) {
      out += needle;
      i = idx + needle.length;
      continue;
    }
    out += wrap(group.content);
    i = group.endIdx + 1;
  }
  return out;
}

/** Replace two-argument LaTeX commands like `\frac{a}{b}`. */
function replaceBinaryCommand(input: string, cmd: string, wrap: (a: string, b: string) => string): string {
  const needle = `\\${cmd}{`;
  let out = "";
  let i = 0;
  while (i < input.length) {
    const idx = input.indexOf(needle, i);
    if (idx === -1) {
      out += input.slice(i);
      break;
    }
    out += input.slice(i, idx);
    const g1 = readBraceGroup(input, idx + needle.length - 1);
    if (!g1) {
      out += needle;
      i = idx + needle.length;
      continue;
    }
    let nextPos = g1.endIdx + 1;
    while (nextPos < input.length && /\s/.test(input[nextPos])) nextPos++;
    const g2 = readBraceGroup(input, nextPos);
    if (!g2) {
      out += input.slice(idx, g1.endIdx + 1);
      i = g1.endIdx + 1;
      continue;
    }
    out += wrap(g1.content, g2.content);
    i = g2.endIdx + 1;
  }
  return out;
}

function formatMathSegment(escapedMath: string): string {
  let s = escapedMath;
  // Unescape escaped ampersand (already HTML-escaped to \&amp;)
  s = s.replace(/\\&amp;/g, "&amp;");
  s = replaceBinaryCommand(s, "frac", (a, b) => `(${formatMathSegment(a)})/(${formatMathSegment(b)})`);
  s = replaceBinaryCommand(s, "dfrac", (a, b) => `(${formatMathSegment(a)})/(${formatMathSegment(b)})`);
  s = replaceBinaryCommand(s, "binom", (a, b) => `C(${formatMathSegment(a)}, ${formatMathSegment(b)})`);
  s = replaceUnaryCommand(s, "sqrt", (inner) => `√(${formatMathSegment(inner)})`);
  s = replaceUnaryCommand(s, "text", (inner) => `<span class="not-italic font-sans">${inner}</span>`);
  s = replaceUnaryCommand(s, "textrm", (inner) => `<span class="not-italic font-sans">${inner}</span>`);
  s = replaceUnaryCommand(s, "mathrm", (inner) => `<span class="not-italic">${inner}</span>`);
  s = replaceUnaryCommand(s, "operatorname", (inner) => `<span class="not-italic">${inner}</span>`);
  s = replaceUnaryCommand(s, "mathbf", (inner) => `<strong>${formatMathSegment(inner)}</strong>`);
  s = replaceUnaryCommand(s, "mathbb", (inner) => `<strong>${inner}</strong>`);
  s = replaceUnaryCommand(s, "mathcal", (inner) => `<em>${inner}</em>`);
  s = replaceUnaryCommand(s, "pmod", (inner) => ` (mod ${formatMathSegment(inner)})`);
  s = replaceUnaryCommand(s, "overline", (inner) => `<span style="text-decoration:overline">${formatMathSegment(inner)}</span>`);

  // Strip sizing helpers
  s = s.replace(/\\(?:left|right|big|Big|bigg|Bigg)\b/g, "");

  // Replace known symbols
  s = s.replace(/\\([a-zA-Z]+|[^a-zA-Z\s])/g, (match) => LATEX_SYMBOLS[match] ?? match);

  // Superscripts & subscripts: ^{...} / ^x and _{...} / _x
  let prev = "";
  let guard = 0;
  while (prev !== s && guard < 8) {
    prev = s;
    guard++;
    s = s.replace(/\^\{([^{}]+)\}/g, "<sup>$1</sup>");
    s = s.replace(/_\{([^{}]+)\}/g, "<sub>$1</sub>");
  }
  s = s.replace(/\^([a-zA-Z0-9])/g, "<sup>$1</sup>");
  s = s.replace(/_([a-zA-Z0-9])/g, "<sub>$1</sub>");

  // Clean up remaining bare braces used for grouping in math
  s = s.replace(/[{}]/g, "");
  return s.trim();
}

const FONT_SIZE_CLASSES: ReadonlyArray<[string, string]> = [
  ["tiny", "text-[0.72em] opacity-85"],
  ["scriptsize", "text-[0.78em] opacity-85"],
  ["footnotesize", "text-[0.84em] opacity-85"],
  ["small", "text-[0.88em] opacity-85"],
  ["normalsize", "text-[1em]"],
  ["large", "text-[1.12em]"],
  ["Large", "text-[1.24em] font-semibold"],
  ["LARGE", "text-[1.36em] font-semibold"],
  ["huge", "text-[1.5em] font-bold"],
  ["Huge", "text-[1.7em] font-bold"],
];

const FONT_SIZE_BRACE_REGEXES: ReadonlyArray<[RegExp, string]> = FONT_SIZE_CLASSES.map(([cmd, cls]) => [
  new RegExp(`\\{\\\\${cmd}\\s+([^{}]+)\\}`, "g"),
  cls,
]);

/**
 * Convert Polygon / ICPC LaTeX prose into XSS-safe HTML.
 * Escapes all raw HTML first and validates image URIs before interpolation.
 */
export function renderStatementLatexToHtml(
  raw: string,
  images?: Record<string, string>,
): string {
  if (!raw || !raw.trim()) return "";

  const safeImages = sanitizeStatementImages(images);

  // Normalize line endings and strip LaTeX comments (% not preceded by \)
  const cleaned = raw
    .replace(/\r\n/g, "\n")
    .replace(/(^|[^\\])%[^\n]*/g, "$1")
    .trim();

  // Escape all HTML entities first (strict XSS boundary)
  let s = escapeHtml(cleaned);

  // Protect \begin{verbatim}...\end{verbatim} blocks from math/punctuation mangling
  const slots: string[] = [];
  const pushSlot = (rendered: string) => {
    const idx = slots.length;
    slots.push(rendered);
    return `\u0000SLOT${idx}\u0000`;
  };

  s = s.replace(/\\begin\{verbatim\}([\s\S]*?)\\end\{verbatim\}/g, (_, b: string) =>
    `\n\n${pushSlot(`<pre class="my-2 overflow-x-auto border border-current/20 p-2 font-mono text-xs">${b.trim()}</pre>`)}\n\n`,
  );

  // Extract display math $$...$$ and \[...\] and inline math $...$ into placeholders
  const pushMath = (expr: string, display: boolean) => {
    const rendered = formatMathSegment(expr);
    return pushSlot(
      display
        ? `<div class="my-2 overflow-x-auto text-center font-serif italic text-[1.05em]">${rendered}</div>`
        : `<span class="font-serif italic">${rendered}</span>`,
    );
  };

  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, m: string) => pushMath(m, true));
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => pushMath(m, true));
  s = s.replace(/(^|[^\\])\$([^$\n]+?)\$/g, (_, lead: string, m: string) => `${lead}${pushMath(m, false)}`);

  // Images: \includegraphics[...]{filename} (strictly validated base64 image data URIs only)
  s = s.replace(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g, (_, rawPath: string) => {
    const resolved = resolveStatementImage(rawPath, safeImages);
    if (!resolved) return `<span class="font-mono text-xs opacity-60">[image: ${rawPath.trim()}]</span>`;
    return pushSlot(
      `<div class="my-3 flex justify-center"><img src="${resolved.src}" alt="${escapeHtml(resolved.alt)}" class="max-h-80 max-w-full border border-current/20" /></div>`,
    );
  });

  // Inline formatting commands (up to 3 passes so nested commands like \small{\textit{...}} or {\bf {\small text}} resolve cleanly)
  for (let pass = 0; pass < 3; pass++) {
    const before = s;
    s = replaceUnaryCommand(s, "textbf", (inner) => `<strong>${inner}</strong>`);
    s = replaceUnaryCommand(s, "bf", (inner) => `<strong>${inner}</strong>`);
    s = replaceUnaryCommand(s, "textit", (inner) => `<em>${inner}</em>`);
    s = replaceUnaryCommand(s, "textsl", (inner) => `<em>${inner}</em>`);
    s = replaceUnaryCommand(s, "emph", (inner) => `<em>${inner}</em>`);
    s = replaceUnaryCommand(s, "texttt", (inner) => `<code class="px-1 py-0.5 font-mono text-[0.9em] bg-black/10 rounded">${inner}</code>`);
    s = replaceUnaryCommand(s, "t", (inner) => `<code class="px-1 py-0.5 font-mono text-[0.9em] bg-black/10 rounded">${inner}</code>`);
    s = replaceUnaryCommand(s, "underline", (inner) => `<u>${inner}</u>`);
    s = replaceUnaryCommand(s, "sout", (inner) => `<s>${inner}</s>`);
    s = replaceUnaryCommand(s, "textsc", (inner) => `<span class="uppercase tracking-wide text-[0.9em]">${inner}</span>`);
    s = replaceUnaryCommand(s, "textrm", (inner) => `<span class="font-serif">${inner}</span>`);
    s = replaceUnaryCommand(s, "textsf", (inner) => `<span class="font-sans">${inner}</span>`);
    s = replaceUnaryCommand(s, "caption", (inner) => `<div class="mt-1 text-center text-[0.88em] italic opacity-80">${inner}</div>`);
    s = replaceUnaryCommand(s, "url", (inner) => `<code class="font-mono text-[0.9em]">${inner}</code>`);
    for (const [cmd, cls] of FONT_SIZE_CLASSES) {
      s = replaceUnaryCommand(s, cmd, (inner) => `<span class="${cls}">${inner}</span>`);
    }
    s = s.replace(/\{\\bf\s+([^{}]+)\}/g, "<strong>$1</strong>");
    s = s.replace(/\{\\(?:it|em)\s+([^{}]+)\}/g, "<em>$1</em>");
    s = s.replace(/\{\\tt\s+([^{}]+)\}/g, `<code class="px-1 py-0.5 font-mono text-[0.9em] bg-black/10 rounded">$1</code>`);
    for (const [re, cls] of FONT_SIZE_BRACE_REGEXES) {
      s = s.replace(re, `<span class="${cls}">$1</span>`);
    }
    if (s === before) break;
  }

  // Lists: \begin{itemize}...\end{itemize} and \begin{enumerate}...\end{enumerate}
  const renderList = (body: string, ordered: boolean) => {
    const items = body
      .split(/\\item\b/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (items.length === 0) return "";
    const tag = ordered ? "ol" : "ul";
    const cls = ordered ? "list-decimal" : "list-disc";
    return `\n\n${pushSlot(`<${tag} class="${cls} pl-5 my-2 space-y-1">${items.map((it) => `<li>${it}</li>`).join("")}</${tag}>`)}\n\n`;
  };
  s = s.replace(/\\begin\{itemize\}([\s\S]*?)\\end\{itemize\}/g, (_, b: string) => renderList(b, false));
  s = s.replace(/\\begin\{enumerate\}([\s\S]*?)\\end\{enumerate\}/g, (_, b: string) => renderList(b, true));

  // Punctuation & line breaks
  s = s.replace(/\\(?:vspace|hspace)\*?\{[^}]*\}/g, "");
  s = s.replace(/\\(?:centering|smallskip|medskip|bigskip|hfill)\b/g, "");
  s = s.replace(/\\&amp;/g, "&amp;");
  s = s.replace(/``/g, "“").replace(/''/g, "”").replace(/---/g, "—").replace(/--/g, "–");
  s = s.replace(/\\\\/g, "<br />");
  s = s.replace(/~/g, "&nbsp;");
  s = s.replace(/\\(?:noindent|newline|par)\b/g, "\n\n");
  s = s.replace(/\\([%$_{}#])/g, "$1");

  // Slot multi-line block environments after inline cleanup so paragraph splitting never splits them mid-tag.
  s = replaceBinaryCommand(s, "epigraph", (quote, author) =>
    `\n\n${pushSlot(`<blockquote class="my-2 border-l-2 border-current/30 pl-3 italic"><p>${quote.trim()}</p><footer class="mt-1 text-right text-[0.85em] not-italic opacity-75">— ${author.trim()}</footer></blockquote>`)}\n\n`,
  );
  s = s.replace(/\\begin\{center\}([\s\S]*?)\\end\{center\}/g, (_, b: string) =>
    `\n\n${pushSlot(`<div class="text-center my-2">${b.trim().replace(/\n{2,}/g, "<br />")}</div>`)}\n\n`,
  );
  s = s.replace(/\\begin\{figure\}(?:\[[^\]]*\])?([\s\S]*?)\\end\{figure\}/g, (_, b: string) =>
    `\n\n${pushSlot(`<div class="text-center my-3">${b.trim().replace(/\n{2,}/g, "<br />")}</div>`)}\n\n`,
  );
  s = s.replace(/\\begin\{quote\}([\s\S]*?)\\end\{quote\}/g, (_, b: string) =>
    `\n\n${pushSlot(`<blockquote class="my-2 border-l-2 border-current/30 pl-3 italic">${b.trim().replace(/\n{2,}/g, "<br />")}</blockquote>`)}\n\n`,
  );

  // Split into paragraphs on blank lines
  const blocks = s
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) => {
      if (/^(?:<(?:ul|ol|div|pre|table|blockquote|h[1-6])\b|\u0000SLOT\d+\u0000$)/i.test(b)) return b;
      return `<p class="leading-relaxed">${b.replace(/\n/g, " ")}</p>`;
    });

  let html = blocks.join("\n");
  for (let pass = 0; pass < 3; pass++) {
    const next = html.replace(/\u0000SLOT(\d+)\u0000/g, (_, idx: string) => slots[Number(idx)] ?? "");
    if (next === html) break;
    html = next;
  }
  return html;
}

/**
 * Parse a Polygon `problem-properties.json` string into a structured `IcpcProblemStatement`.
 */
export function parsePolygonPropertiesJson(
  rawJson: string,
  images?: Record<string, string>,
): IcpcProblemStatement | null {
  try {
    const obj = JSON.parse(rawJson) as Record<string, unknown>;
    if (!obj || typeof obj !== "object") return null;
    return sanitizeIcpcProblemStatement({
      format: "polygon-json",
      title: obj.name,
      legend: obj.legend,
      input: obj.input,
      output: obj.output,
      interaction: obj.interaction,
      scoring: obj.scoring,
      notes: obj.notes,
      images,
    });
  } catch {
    return null;
  }
}

/**
 * Parse a Polygon or ICPC/Kattis `.tex` problem statement into structured sections.
 */
export function parseLatexStatement(
  rawTex: string,
  images?: Record<string, string>,
): IcpcProblemStatement | null {
  if (!rawTex || !rawTex.trim()) return null;

  // Strip comments
  const tex = rawTex.replace(/\r\n/g, "\n").replace(/(^|[^\\])%[^\n]*/g, "$1");

  // Extract \problemname{...} or \begin{problem}{...} with balanced braces
  let title: string | undefined;
  const pnIdx = tex.indexOf("\\problemname{");
  if (pnIdx !== -1) {
    title = readBraceGroup(tex, pnIdx + "\\problemname".length)?.content.trim();
  }

  let body = tex;
  const bpMatch = body.match(/\\begin\{problem\}/);
  if (bpMatch && bpMatch.index !== undefined) {
    let cursor = bpMatch.index + bpMatch[0].length;
    for (let arg = 0; arg < 6; arg++) {
      while (cursor < body.length && /\s/.test(body[cursor])) cursor++;
      const g = readBraceGroup(body, cursor);
      if (!g) break;
      if (arg === 0 && !title) title = g.content.trim();
      cursor = g.endIdx + 1;
    }
    body = `${body.slice(0, bpMatch.index)}${body.slice(cursor)}`;
  }

  body = body
    .replace(/\\end\{problem\}/g, "")
    .replace(/\\begin\{example\}[\s\S]*?\\end\{example\}/g, "")
    .replace(/\\Examples\b/g, "");
  body = replaceUnaryCommand(body, "problemname", () => "").trim();

  if (!body) return null;

  const sectionPattern =
    /(?:\\(InputFile|OutputFile|Interaction|Scoring|Notes?)\b|\\section\*?\{(Input|Output|Interaction|Scoring|Notes?)\})/gi;

  const markers: Array<{ kind: "input" | "output" | "interaction" | "scoring" | "notes"; index: number; length: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = sectionPattern.exec(body)) !== null) {
    const rawKind = (m[1] || m[2] || "").toLowerCase();
    const kind =
      rawKind.startsWith("input")
        ? "input"
        : rawKind.startsWith("output")
          ? "output"
          : rawKind.startsWith("interact")
            ? "interaction"
            : rawKind.startsWith("scor")
              ? "scoring"
              : "notes";
    markers.push({ kind, index: m.index, length: m[0].length });
  }

  const sections: Partial<Record<"legend" | "input" | "output" | "interaction" | "scoring" | "notes", string>> = {};
  if (markers.length === 0) {
    sections.legend = body;
  } else {
    const lead = body.slice(0, markers[0].index).trim();
    if (lead) sections.legend = lead;
    for (let i = 0; i < markers.length; i++) {
      const start = markers[i].index + markers[i].length;
      const end = i + 1 < markers.length ? markers[i + 1].index : body.length;
      const chunk = body.slice(start, end).trim();
      if (chunk) {
        const key = markers[i].kind;
        sections[key] = sections[key] ? `${sections[key]}\n\n${chunk}` : chunk;
      }
    }
  }

  for (const k of Object.keys(sections) as Array<keyof typeof sections>) {
    const v = sections[k];
    if (v) sections[k] = v.replace(/\\end\{document\}[\s\S]*$/i, "").trim();
  }

  return sanitizeIcpcProblemStatement({
    format: "latex",
    title,
    ...sections,
    images,
  });
}

const DROPPED_HTML_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "noscript",
  "template",
]);

function extractHtmlBody(rawHtml: string): string {
  const lower = rawHtml.toLowerCase();
  const openIdx = lower.indexOf("<body");
  if (openIdx === -1) return rawHtml;
  const openEnd = rawHtml.indexOf(">", openIdx + 5);
  if (openEnd === -1) return rawHtml;
  const closeIdx = lower.lastIndexOf("</body>");
  if (closeIdx === -1 || closeIdx < openEnd) return rawHtml.slice(openEnd + 1);
  return rawHtml.slice(openEnd + 1, closeIdx);
}

function findHtmlCommentEnd(input: string, from: number): number {
  const stdEnd = input.indexOf("-->", from);
  const bangEnd = input.indexOf("--!>", from);
  if (stdEnd === -1 && bangEnd === -1) return input.length;
  if (stdEnd !== -1 && (bangEnd === -1 || stdEnd < bangEnd)) return stdEnd + 3;
  return bangEnd + 4;
}

function findTagEnd(input: string, from: number): number {
  let quote: string | null = null;
  for (let idx = from; idx < input.length; idx++) {
    const ch = input[idx];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return idx;
    }
  }
  return -1;
}

function isTagNameStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    ch === ":" ||
    ch === "-"
  );
}

/**
 * Strict allowlist HTML sanitizer for pre-rendered HTML statements (e.g. Polygon `problem.html`).
 * Uses a single-pass state-machine tokenizer (no HTML-filtering regexes): drops script/style/svg/
 * math/iframe/etc. bodies completely, strips `<!-- ... -->` and `<!-- ... --!>` comments, keeps
 * only allowlisted tags with strictly validated `src` & `alt` on `<img>`, and escapes stray `<`/`>`.
 */
export function sanitizeStatementHtml(rawHtml: string, images?: Record<string, string>): string {
  const safeImages = sanitizeStatementImages(images);
  const input = extractHtmlBody(rawHtml);
  const len = input.length;
  const out: string[] = [];
  let dropDepth = 0;
  let i = 0;

  while (i < len) {
    const lt = input.indexOf("<", i);
    if (lt === -1) {
      if (dropDepth === 0) out.push(input.slice(i).replaceAll(">", "&gt;"));
      break;
    }
    if (lt > i && dropDepth === 0) {
      out.push(input.slice(i, lt).replaceAll(">", "&gt;"));
    }

    // HTML comment (`<!-- ... -->` or `<!-- ... --!>` or unclosed `<!-- ...`)
    if (input.startsWith("<!--", lt)) {
      i = findHtmlCommentEnd(input, lt + 4);
      continue;
    }

    const next = input[lt + 1];
    if (!next) {
      if (dropDepth === 0) out.push("&lt;");
      break;
    }

    // Bogus comment / DOCTYPE / processing instruction (`<!...>` or `<?...>`)
    if (next === "!" || next === "?") {
      const end = input.indexOf(">", lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    const isClosing = next === "/";
    const nameStart = lt + (isClosing ? 2 : 1);
    if (nameStart >= len || !isTagNameStart(input[nameStart])) {
      if (dropDepth === 0) out.push("&lt;");
      i = lt + 1;
      continue;
    }

    let nameEnd = nameStart + 1;
    while (nameEnd < len && isTagNameChar(input[nameEnd])) nameEnd++;
    const gt = findTagEnd(input, nameEnd);
    if (gt === -1) {
      // Unclosed tag at EOF: drop it completely
      break;
    }

    const tag = input.slice(nameStart, nameEnd).toLowerCase();
    const rawAttrs = input.slice(nameEnd, gt);
    i = gt + 1;

    if (DROPPED_HTML_TAGS.has(tag)) {
      if (isClosing) {
        if (dropDepth > 0) dropDepth--;
      } else if (!rawAttrs.trimEnd().endsWith("/")) {
        dropDepth++;
      }
      continue;
    }

    if (dropDepth > 0 || !ALLOWED_HTML_TAGS.has(tag)) continue;

    if (isClosing) {
      if (!VOID_HTML_TAGS.has(tag)) out.push(`</${tag}>`);
      continue;
    }

    if (tag === "img") {
      const srcMatch = rawAttrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
      const rawSrc = (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? "").trim();
      let resolved: string | undefined;
      if (SAFE_IMAGE_DATA_URI_RE.test(rawSrc)) {
        resolved = rawSrc;
      } else {
        resolved = resolveStatementImage(rawSrc, safeImages)?.src;
      }
      if (!resolved) continue;
      const altMatch = rawAttrs.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const alt = escapeHtml((altMatch?.[1] ?? altMatch?.[2] ?? "figure").slice(0, 80));
      out.push(`<img src="${resolved}" alt="${alt}" class="max-h-80 max-w-full my-2 border border-current/20" />`);
      continue;
    }

    out.push(VOID_HTML_TAGS.has(tag) ? `<${tag} />` : `<${tag}>`);
  }

  return out.join("").trim();
}
