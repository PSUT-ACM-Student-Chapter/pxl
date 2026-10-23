import type { Metadata } from "next";
import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireMember } from "@/lib/auth";
import { LANGUAGES } from "@/lib/ide";
import { listFiles } from "@/lib/ide-files";
import { deleteFileAction, newFile } from "./actions";

export const metadata: Metadata = { title: "PXL IDE · PXL Arena" };

const when = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Amman" });

/** PXL IDE: your saved files, and a new one. */
export default async function IdeHome() {
  const me = await requireMember();
  const files = await listFiles(me.id);
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Pxl mood="happy" size={56} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-navy sm:text-xl">PXL IDE</h1>
          <p className="font-term text-xl text-acm-dark">&gt; write, run and test C++, Java and Python right here. then submit on Codeforces.</p>
        </div>
      </div>

      <Window title="NEW_FILE.EXE">
        <form action={newFile} className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <label htmlFor="nf-title" className="label block">
              Name
            </label>
            <input id="nf-title" name="title" maxLength={80} placeholder="e.g. 1754A Technical Support" className="field mt-1" />
          </div>
          <div>
            <label htmlFor="nf-lang" className="label block">
              Language
            </label>
            <select id="nf-lang" name="language" className="field mt-1 w-auto">
              {Object.entries(LANGUAGES).map(([id, l]) => (
                <option key={id} value={id}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <button className="btn">+ NEW FILE</button>
        </form>
        <p className="mt-3 text-sm text-ink/75">
          Tip: <strong>Open in PXL IDE</strong> on a gitgud, Gimme pick or Daily Gud problem makes a file for that problem.
        </p>
      </Window>

      <Window title={`MY_FILES (${files.length})`}>
        {files.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no files yet.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {files.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="w-16 shrink-0 border-2 border-ink bg-sky text-center font-pixel text-[7px] leading-relaxed">{f.language.toUpperCase()}</span>
                <Link href={`/ide/${f.id}`} className="min-w-0 flex-1 truncate font-semibold hover:underline">
                  {f.title}
                </Link>
                {f.shared && <span className="font-pixel text-[7px] text-acm-dark">SHARED</span>}
                <span className="font-term text-base text-ink/70">{when.format(f.updatedAt)}</span>
                <Link href={`/ide/${f.id}`} className="chip">
                  OPEN ▶
                </Link>
                <form action={deleteFileAction}>
                  <input type="hidden" name="id" value={f.id} />
                  <button className="chip chip-danger" aria-label={`Delete ${f.title}`}>
                    DELETE
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Window>
    </div>
  );
}
