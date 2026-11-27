import type { Metadata } from "next";
import Link from "next/link";
import { Empty } from "@/components/Empty";
import { dateTimeFmt } from "@/components/format";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireMember } from "@/lib/auth";
import { LANGUAGES, type Language } from "@/lib/ide";
import { getUserTemplates, listFiles, listTemplates, listTrash } from "@/lib/ide-files";
import { clearDefaultTemplateAction, copySharedAction, deleteFileAction, emptyTrashAction, newFile, purgeFileAction, restoreFileAction } from "./actions";

export const metadata: Metadata = { title: "PXL IDE · PXL Arena" };

const KIND_LABEL: Record<string, string> = {
  template: "TEMPLATE",
  trick: "TRICK",
  cheatsheet: "CHEAT SHEET",
  starter: "STARTER",
};

/** PXL IDE: your saved files, club templates, trash, and a new/uploaded file. */
export default async function IdeHome({ searchParams }: PageProps<"/ide">) {
  const me = await requireMember();
  const [files, trash, templates, userTemplates, { link, ext, upload }] = await Promise.all([listFiles(me.id), listTrash(me.id), listTemplates(), getUserTemplates(me.id), searchParams]);
  const savedTemplateLangs = (Object.keys(userTemplates) as Language[]).filter((l) => Boolean(userTemplates[l]?.trim()));
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Pxl mood="happy" size={56} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">PXL IDE</h1>
          <p className="font-term text-xl text-acm-dark">&gt; write, run and test C++, Java and Python right here. then submit on Codeforces.</p>
        </div>
      </div>

      <Window title="NEW_FILE.EXE" tour="ide-new">
        <form action={newFile} className="flex flex-wrap items-end gap-3">
          <div className="min-w-48 flex-1">
            <label htmlFor="nf-title" className="label block">
              Name
            </label>
            <input id="nf-title" name="title" maxLength={80} placeholder="e.g. bfs.py or 1754A Technical Support" className="field mt-1" />
          </div>
          <div className="min-w-48 basis-full sm:flex-1 sm:basis-auto">
            <label htmlFor="nf-link" className="label block">
              Codeforces problem link (optional)
            </label>
            <input
              id="nf-link"
              name="link"
              inputMode="url"
              maxLength={300}
              placeholder="https://codeforces.com/problemset/problem/1754/A"
              aria-describedby="nf-link-help"
              aria-invalid={link === "bad" || undefined}
              className="field mt-1"
            />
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
          <div className="min-w-48 basis-full sm:basis-auto">
            <label htmlFor="nf-upload" className="label block">
              Or upload a file (optional)
            </label>
            <input id="nf-upload" name="upload" type="file" accept=".cpp,.cc,.cxx,.h,.hpp,.c,.java,.py" className="field mt-1 text-sm" />
          </div>
          <button className="btn">+ NEW FILE</button>
        </form>
        {link === "bad" && (
          <p role="alert" className="mt-3 border-2 border-line bg-signal px-3 py-2 text-sm text-white">
            That doesn&apos;t look like a Codeforces problem link. Paste one like codeforces.com/problemset/problem/1754/A or codeforces.com/contest/1754/problem/A.
          </p>
        )}
        {typeof ext === "string" && ext && (
          <p role="alert" className="mt-3 border-2 border-line bg-signal px-3 py-2 text-sm text-white">
            Unsupported file extension &ldquo;.{ext.slice(0, 16)}&rdquo;. Only C++ (.cpp), Java (.java), and Python (.py) are supported (or leave off the extension).
          </p>
        )}
        {upload === "big" && (
          <p role="alert" className="mt-3 border-2 border-line bg-signal px-3 py-2 text-sm text-white">
            Uploaded file is too large (max 500 KB).
          </p>
        )}
        <p id="nf-link-help" className="mt-3 text-sm text-ink/75">
          With a link, the file is tied to that problem, just like <strong>Open in PXL IDE</strong>: it&apos;s named after the problem (unless you give a name),
          links to it, and starts with its sample tests if anyone has imported them. Opening the same problem again brings you back to the same file.
        </p>
        <p className="mt-2 text-sm text-ink/75">
          Tip: open any file and pick <strong>FILE ▾ → Save as my default template</strong> so new files start with your own starter code.
        </p>
        {savedTemplateLangs.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t-2 border-line/20 pt-3 text-xs">
            <span className="font-semibold text-ink/80">Your saved starter templates:</span>
            {savedTemplateLangs.map((l) => (
              <form key={l} action={clearDefaultTemplateAction} className="inline-flex items-center gap-1 border-2 border-line bg-phosphor/40 px-2 py-0.5 font-mono">
                <input type="hidden" name="language" value={l} />
                <span>★ {LANGUAGES[l].label}</span>
                <button className="ml-1 text-signal hover:underline" title={`Reset ${LANGUAGES[l].label} default template`}>
                  reset
                </button>
              </form>
            ))}
          </div>
        )}
      </Window>

      <Window title={`MY_FILES (${files.length})`} tour="ide-files">
        {files.length === 0 ? (
          <Empty action={{ href: "/gitgud", label: "PICK A PROBLEM ▶" }}>no files yet. name one above, upload a file, paste a Codeforces link, or open a problem from GIT GUD.</Empty>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {files.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="w-16 shrink-0 border-2 border-line bg-sky text-center font-pixel text-[7px] leading-relaxed">{f.language.toUpperCase()}</span>
                <Link href={`/ide/${f.id}`} className="min-w-0 flex-1 truncate font-semibold hover:underline">
                  {f.title}
                </Link>
                {f.templateKind && <span className="border-2 border-line bg-phosphor/60 px-1.5 py-0.5 font-pixel text-[7px]">{KIND_LABEL[f.templateKind] ?? "TEMPLATE"}</span>}
                {f.shared && <span className="font-pixel text-[7px] text-acm-dark">SHARED</span>}
                <span className="font-term text-base text-ink/70">{dateTimeFmt.format(f.updatedAt)}</span>
                <Link href={`/ide/${f.id}`} className="chip">
                  OPEN ▶
                </Link>
                <form action={deleteFileAction}>
                  <input type="hidden" name="id" value={f.id} />
                  <button className="chip chip-danger" aria-label={`Move ${f.title} to trash`}>
                    TRASH
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Window>

      {templates.length > 0 && (
        <Window title={`TEMPLATES_AND_TRICKS (${templates.length})`}>
          <p className="mb-3 text-sm text-ink/75">
            Starter files, cheat sheets and tricks shared by PSUT ACM coaches and trainers. Copy any of them to your files or open directly in ide.psutacm.com.
          </p>
          <ul className="divide-y-2 divide-ink/10">
            {templates.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="w-16 shrink-0 border-2 border-line bg-sky text-center font-pixel text-[7px] leading-relaxed">{t.language.toUpperCase()}</span>
                <span className="border-2 border-line bg-phosphor/60 px-1.5 py-0.5 font-pixel text-[7px]">{KIND_LABEL[t.templateKind ?? "template"] ?? "TEMPLATE"}</span>
                <Link href={`/ide/s/${t.shareToken}`} className="min-w-0 flex-1 truncate font-semibold hover:underline">
                  {t.title}
                </Link>
                <span className="font-term text-base text-ink/70">by {t.owner}</span>
                <form action={copySharedAction}>
                  <input type="hidden" name="token" value={t.shareToken!} />
                  <button className="chip">COPY TO MY FILES</button>
                </form>
                <a href={`/ide/s/${t.shareToken}/open`} target="_blank" rel="noreferrer noopener" className="chip">
                  PXL IDE ↗
                </a>
              </li>
            ))}
          </ul>
        </Window>
      )}

      {trash.length > 0 && (
        <Window title={`TRASH (${trash.length})`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink/75">Deleted files stay in Trash for 30 days, then are cleared automatically.</p>
            <form action={emptyTrashAction}>
              <button className="chip chip-danger">EMPTY TRASH</button>
            </form>
          </div>
          <ul className="divide-y-2 divide-ink/10">
            {trash.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="w-16 shrink-0 border-2 border-line bg-panel text-center font-pixel text-[7px] leading-relaxed">{f.language.toUpperCase()}</span>
                <span className="min-w-0 flex-1 truncate text-ink/80">{f.title}</span>
                {f.deletedAt && <span className="font-term text-base text-ink/60">trashed {dateTimeFmt.format(f.deletedAt)}</span>}
                <form action={restoreFileAction}>
                  <input type="hidden" name="id" value={f.id} />
                  <button className="chip">RESTORE</button>
                </form>
                <form action={purgeFileAction}>
                  <input type="hidden" name="id" value={f.id} />
                  <button className="chip chip-danger" aria-label={`Delete ${f.title} forever`}>
                    DELETE FOREVER
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </Window>
      )}
    </div>
  );
}
