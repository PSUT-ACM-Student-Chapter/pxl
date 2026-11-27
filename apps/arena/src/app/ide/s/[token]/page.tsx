import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { LANGUAGES } from "@/lib/ide";
import { sharedFile } from "@/lib/ide-files";
import { publicIdeUrl } from "@/lib/ide-share";
import { copySharedAction } from "../../actions";
import { Editor } from "../../Editor";

export const metadata: Metadata = { title: "Shared code · PXL IDE" };

/** A file someone shared: read-only, and copyable into your own files or opened in ide.psutacm.com. */
export default async function SharedCode({ params }: PageProps<"/ide/s/[token]">) {
  const { token } = await params;
  const [shared, user] = await Promise.all([sharedFile(token), currentUser()]);
  if (!shared) notFound();
  const f = shared.file;
  const publicUrl = await publicIdeUrl({ name: f.title, language: f.language, code: f.code, input: f.stdin });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-pixel text-sm leading-relaxed text-title">{f.title}</h1>
        <span className="font-term text-lg text-ink/75">
          by {shared.owner} · {LANGUAGES[f.language].label} · read-only
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <a href={publicUrl} target="_blank" rel="noreferrer noopener" className="btn btn-ghost">
            OPEN IN PXL IDE ↗
          </a>
          {user?.cfHandle ? (
            <form action={copySharedAction}>
              <input type="hidden" name="token" value={token} />
              <button className="btn">COPY TO MY FILES</button>
            </form>
          ) : (
            <Link href="/login" className="btn">
              SIGN IN TO COPY
            </Link>
          )}
        </span>
      </div>
      <Editor value={f.code} language={f.language} readOnly label={`${f.title} (read-only)`} />
      {f.tests.length > 0 && (
        <Window title={`TESTS (${f.tests.length})`}>
          <ol className="grid gap-3 md:grid-cols-2">
            {f.tests.map((t, n) => (
              <li key={n} className="text-xs">
                <p className="label">Test {n + 1}</p>
                <pre className="mt-1 max-h-32 overflow-auto border-2 border-line bg-panel p-2 font-mono whitespace-pre-wrap">{t.input}</pre>
                <pre className="mt-1 max-h-32 overflow-auto border-2 border-ink/40 bg-surface p-2 font-mono whitespace-pre-wrap">{t.expected}</pre>
              </li>
            ))}
          </ol>
        </Window>
      )}
    </div>
  );
}
