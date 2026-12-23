"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

function triggerSingleFileDownload(downloadName: string, code: string) {
  const leaf = downloadName.split("/").pop()?.replace(/[\r\n"]/g, "") || "solution.txt";
  const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = leaf;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CodeArchiveViewer({
  code,
  displayTitle,
  downloadName,
  language,
  subtitlePrefix,
  subtitle,
  loading = false,
  error = null,
  beforeActions,
  afterActions,
  maxHeightClass = "max-h-[600px]",
  containerRef,
  tabIndex,
  className = "",
}: {
  code: string | null;
  displayTitle: string;
  downloadName?: string;
  language?: string | null;
  subtitlePrefix?: string | null;
  subtitle?: string | null;
  loading?: boolean;
  error?: string | null;
  beforeActions?: ReactNode;
  afterActions?: ReactNode;
  maxHeightClass?: string;
  containerRef?: RefObject<HTMLDivElement | null>;
  tabIndex?: number;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const lines = useMemo(() => (code !== null ? code.split("\n") : []), [code]);

  const handleCopy = async () => {
    if (code === null) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      ref={containerRef}
      tabIndex={tabIndex}
      className={`border-2 border-line bg-surface shadow-[2px_2px_0_0_var(--color-shadow)] ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line bg-panel px-4 py-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold text-title break-all">{displayTitle}</span>
            {language && (
              <span className="border border-control/75 bg-surface px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-ink/85">
                {language}
              </span>
            )}
          </div>
          {code !== null && (
            <p className="font-mono text-[11px] text-ink/65">
              {subtitlePrefix ? `${subtitlePrefix} · ` : ""}
              {lines.length} {lines.length === 1 ? "line" : "lines"}
              {subtitle ? ` · ${subtitle}` : ""}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {beforeActions}
          {code !== null && (
            <>
              <button
                type="button"
                onClick={() => triggerSingleFileDownload(downloadName ?? displayTitle, code)}
                className="min-h-9 border border-control bg-surface px-3 py-1.5 font-mono text-xs font-bold text-title hover:bg-ink/5"
              >
                DOWNLOAD
              </button>
              <button
                type="button"
                onClick={handleCopy}
                aria-live="polite"
                className="min-h-9 border border-line bg-acm px-3 py-1.5 font-mono text-xs font-bold text-white hover:brightness-110"
              >
                {copied ? "COPIED ✓" : "COPY CODE"}
              </button>
            </>
          )}
          {afterActions}
        </div>
      </div>

      {loading && code === null ? (
        <div className="p-6 text-center font-mono text-xs text-ink/70">Loading source code…</div>
      ) : error ? (
        <div className="p-6 font-mono text-xs text-signal">{error}</div>
      ) : code !== null ? (
        <div className={`${maxHeightClass} overflow-auto font-mono text-[13px] leading-6`}>
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, idx) => (
                <tr key={idx} className="hover:bg-acm/5">
                  <td className="w-12 select-none border-r border-control/35 px-3 py-0.5 text-right align-top text-xs text-ink/50">
                    {idx + 1}
                  </td>
                  <td className="px-4 py-0.5 whitespace-pre text-ink">{line || " "}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
