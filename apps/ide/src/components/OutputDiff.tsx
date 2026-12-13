import { type CompareOptions, type LineDiff, firstDiff } from "@/lib/ide";

// Where a program's output stops matching the expected output: the first
// differing line (or token when ignoring whitespace), then both outputs side
// by side with every differing row marked.

const MAX_ROWS = 200;

export function OutputDiff({
  expected,
  got,
  options,
  diff,
}: {
  expected: string;
  got: string;
  options?: CompareOptions;
  diff?: LineDiff | null;
}) {
  const d = diff !== undefined ? diff : firstDiff(expected, got, options);
  if (!d) return null;
  const isToken = d.mode === "token";
  const unit = isToken ? "Token" : "Line";
  const units = isToken ? "tokens" : "lines";
  const bad = new Set(d.bad);
  const rows = Math.max(d.expectedLines.length, d.gotLines.length);
  // Show the area around the first difference when the output is long.
  const from = rows > MAX_ROWS ? Math.max(0, d.line - 1 - 20) : 0;
  const to = Math.min(rows, from + MAX_ROWS);
  const show = (s: string | null) =>
    s === null ? (isToken ? "(missing token)" : "(no line here)") : s === "" ? "(empty line)" : s;

  return (
    <div className="space-y-2">
      <div className="border-2 border-signal bg-signal/5 p-2 text-sm">
        <p className="font-semibold text-signal">
          ✖ {unit} {d.line} differs{d.col !== null ? `, from character ${d.col}` : ""}
          {d.bad.length > 1 ? ` (${d.bad.length} ${units} differ in all)` : ""}
        </p>
        <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 font-mono text-xs">
          <dt className="text-ink/70">expected</dt>
          <dd className="overflow-x-auto whitespace-pre">{show(d.expected)}</dd>
          <dt className="text-ink/70">yours</dt>
          <dd className="overflow-x-auto whitespace-pre">
            {show(d.got)}
            {d.col !== null && (
              <span aria-hidden className="block text-signal">
                {" ".repeat(d.col - 1)}^
              </span>
            )}
          </dd>
        </dl>
      </div>
      <div className="max-h-64 overflow-auto border-2 border-line/40">
        <table className="w-full border-collapse font-mono text-xs">
          <thead className="sticky top-0 bg-panel text-left">
            <tr>
              <th className="w-10 px-1.5 py-1 text-right text-ink/60">{isToken ? "tok" : "#"}</th>
              <th className="px-1.5 py-1">expected</th>
              <th className="px-1.5 py-1">yours</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: to - from }, (_, k) => from + k).map((i) => {
              const wrong = bad.has(i + 1);
              return (
                <tr key={i} className={i + 1 === d.line ? "bg-signal/25" : wrong ? "bg-signal/10" : ""}>
                  <td className={`px-1.5 text-right ${wrong ? "font-bold text-signal" : "text-ink/50"}`}>{i + 1}</td>
                  <td className="px-1.5 whitespace-pre">{d.expectedLines[i] ?? ""}</td>
                  <td className="px-1.5 whitespace-pre">{d.gotLines[i] ?? ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows > to - from && (
        <p className="text-xs text-ink/60">
          Showing {units} {from + 1}–{to} of {rows}.
        </p>
      )}
    </div>
  );
}
