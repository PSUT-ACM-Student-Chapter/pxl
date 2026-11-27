import Link from "next/link";
import { copySharedAction } from "@/app/ide/actions";
import { LANGUAGES } from "@/lib/ide";
import type { CodeFile } from "@/lib/ide-files";

/**
 * Embedded read-only preview of a shared Arena IDE file (/ide/s/<token>),
 * used inside lectures and coach feedback so teachers and coaches can write
 * code in the IDE and share it live with COPY TO MY FILES + OPEN IN PXL IDE.
 */
export function EmbeddedCode({ file, owner, canCopy = true }: { file: CodeFile; owner: string | null; canCopy?: boolean }) {
  const token = file.shareToken;
  if (!token) return null;
  return (
    <div className="border-2 border-line bg-panel">
      <div className="flex flex-wrap items-center gap-2 border-b-2 border-line/30 px-3 py-2">
        <span className="border-2 border-line bg-sky px-1.5 py-0.5 font-pixel text-[7px] leading-relaxed">{file.language.toUpperCase()}</span>
        <Link href={`/ide/s/${token}`} className="min-w-0 flex-1 truncate font-semibold hover:underline">
          {file.title}
        </Link>
        {owner && <span className="font-term text-base text-ink/70">by {owner}</span>}
        <span className="font-term text-base text-ink/70">{LANGUAGES[file.language].label}</span>
        {file.tests.length > 0 && (
          <span className="font-term text-base text-ink/70">
            · {file.tests.length} test{file.tests.length === 1 ? "" : "s"}
          </span>
        )}
        {canCopy && (
          <form action={copySharedAction}>
            <input type="hidden" name="token" value={token} />
            <button className="chip">COPY TO MY FILES</button>
          </form>
        )}
        <a href={`/ide/s/${token}/open`} target="_blank" rel="noreferrer noopener" className="chip">
          PXL IDE ↗
        </a>
        <Link href={`/ide/s/${token}`} className="chip">
          FULL ↗
        </Link>
      </div>
      <pre className="max-h-80 overflow-auto bg-[var(--code-bg)] p-3 font-mono text-xs leading-relaxed text-ink">{file.code}</pre>
    </div>
  );
}
