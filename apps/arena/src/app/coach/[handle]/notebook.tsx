import { dateTimeFmt, fullDateFmt } from "@/components/format";
import { UserText } from "@/components/UserText";
import { Window } from "@/components/Window";
import { problemUrl } from "@/lib/cf";
import type { feedbackFor, notebook } from "@/lib/coach-notebook";
import { isLink } from "@/lib/coach-stats";
import { ConfirmSubmit } from "../../training/forms";
import { deleteFeedbackAction, deleteTraineeNoteAction } from "../actions";
import { CheatSheetForm, NotebookForm } from "../forms";
import { SheetExport } from "./sheet-export";

// NOTEBOOK (coaching v2, phase 7): the member's notebook, and the coach's feedback.

type Note = NonNullable<Awaited<ReturnType<typeof notebook>>>[number];
type Feedback = NonNullable<Awaited<ReturnType<typeof feedbackFor>>>[number];

const empty = (text: string) => <p className="font-term text-xl text-ink/70">&gt; {text}</p>;

/** The cheat sheet (with DOWNLOAD / SAVE AS PDF), then the notes last edited first; `edit` (the owner only) gives the forms. */
export function Notebook({ list, edit, handle }: { list: Note[]; edit: boolean; handle: string }) {
  const sheet = list.find((n) => n.kind === "cheatsheet");
  const notes = list.filter((n) => n.kind !== "cheatsheet");
  return (
    <>
      <Window title="CHEAT_SHEET.TXT">
        {edit ? <CheatSheetForm body={sheet?.body ?? ""} /> : sheet ? <UserText className="whitespace-pre-wrap font-mono text-sm" text={sheet.body} /> : empty("no cheat sheet yet.")}
        {sheet && <p className="mt-2 text-xs text-ink/70">Saved {dateTimeFmt.format(sheet.updatedAt)}</p>}
        {sheet && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <SheetExport handle={handle} body={sheet.body} saved={fullDateFmt.format(sheet.updatedAt)} />
          </div>
        )}
      </Window>
      <Window title={`NOTEBOOK (${notes.length})`}>
        <div className="space-y-4">
          {edit && <NotebookForm />}
          {notes.length === 0 && empty(`no notes yet${edit ? ": the key idea of a problem, what went wrong, what to remember." : "."}`)}
          {notes.length > 0 && (
            <ul className="divide-y-2 divide-ink/10">
              {notes.map((n) => (
                <li key={n.id} className="space-y-1 py-2 text-sm">
                  <p className="text-ink/70">
                    {n.problemKey && (
                      <>
                        <a href={problemUrl(n.problemKey)} target="_blank" rel="noreferrer" className="font-semibold text-ink hover:underline">
                          {n.problemKey} ↗
                        </a>{" "}
                        ·{" "}
                      </>
                    )}
                    {dateTimeFmt.format(n.updatedAt)}
                  </p>
                  <UserText className="whitespace-pre-wrap" text={n.body} />
                  {edit && (
                    <details>
                      <summary className="chip cursor-pointer list-none">✎ EDIT</summary>
                      <div className="mt-2 space-y-2">
                        <NotebookForm note={n} />
                        <form action={deleteTraineeNoteAction}>
                          <input type="hidden" name="note" value={n.id} />
                          <ConfirmSubmit message="Delete this note?">DELETE</ConfirmSubmit>
                        </form>
                      </div>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Window>
    </>
  );
}

/** The coach's feedback, newest first, each with the problem it's on (unless `bare`); `edit` gives the current coach DELETE. */
export function FeedbackList({ list, edit, bare = false }: { list: Feedback[]; edit: boolean; bare?: boolean }) {
  if (!list.length) return bare ? null : empty("no feedback yet.");
  return (
    <ul className="divide-y-2 divide-ink/10">
      {list.map((f) => (
        <li key={f.id} className="space-y-2 py-2 text-sm">
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-ink/70">
                {!bare && f.problemKey && (
                  <>
                    <a href={isLink(f.problemKey) ? f.problemKey : problemUrl(f.problemKey)} target="_blank" rel="noreferrer" className="font-semibold text-ink hover:underline">
                      {isLink(f.problemKey) ? "Link" : f.problemKey.replace("-", "")} ↗
                    </a>{" "}
                    ·{" "}
                  </>
                )}
                {dateTimeFmt.format(f.createdAt)}
              </p>
              <UserText className="whitespace-pre-wrap" text={f.body} />
            </div>
            {edit && (
              <form action={deleteFeedbackAction}>
                <input type="hidden" name="feedback" value={f.id} />
                <ConfirmSubmit message="Delete this feedback?">DELETE</ConfirmSubmit>
              </form>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
