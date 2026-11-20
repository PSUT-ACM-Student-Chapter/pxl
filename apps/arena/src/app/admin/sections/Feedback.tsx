import Link from "next/link";
import { Window } from "@/components/Window";
import { FEEDBACK_KINDS, FEEDBACK_LIMITS, FEEDBACK_STATUSES, type FeedbackKind, type FeedbackStatus, feedbackInbox } from "@/lib/feedback";
import { githubIssuesConfigured } from "@/lib/github-issues";
import { saveFeedback } from "../actions";
import { GithubIssueForm } from "../forms";
import { dateTimeFmt } from "@/components/format";


/** Ideas and bug reports from /help: read them, set a status, reply to the sender. Developers don't see senders' emails. */
export async function Feedback({ admin, status, kind }: { admin: boolean; status?: FeedbackStatus; kind?: FeedbackKind }) {
  const items = await feedbackInbox({ status, kind });
  const github = admin && githubIssuesConfigured();
  const filter = (s?: string, k?: string) => `/admin?section=feedback${s ? `&status=${s}` : ""}${k ? `&kind=${k}` : ""}`;
  return (
    <div className="space-y-6">
      <p className="text-sm">
        Members send these from <strong>help ?</strong> in the top bar. They see the status and your reply on their Help page, so keep replies friendly.
      </p>
      <nav aria-label="Filter feedback" className="flex flex-wrap gap-2">
        <Link href={filter(undefined, kind)} className={`chip ${!status ? "!bg-amber" : ""}`} aria-current={!status ? "page" : undefined}>
          ALL
        </Link>
        {(Object.keys(FEEDBACK_STATUSES) as FeedbackStatus[]).map((s) => (
          <Link key={s} href={filter(s, kind)} className={`chip ${status === s ? "!bg-amber" : ""}`} aria-current={status === s ? "page" : undefined}>
            {FEEDBACK_STATUSES[s]}
          </Link>
        ))}
        <span className="mx-1 self-center text-ink/40">|</span>
        <Link href={filter(status)} className={`chip ${!kind ? "!bg-amber" : ""}`}>
          BOTH
        </Link>
        {(Object.keys(FEEDBACK_KINDS) as FeedbackKind[]).map((k) => (
          <Link key={k} href={filter(status, k)} className={`chip ${kind === k ? "!bg-amber" : ""}`}>
            {FEEDBACK_KINDS[k].toUpperCase()}
          </Link>
        ))}
      </nav>
      <Window title={`INBOX (${items.length})`}>
        {items.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; nothing here.</p>
        ) : (
          <ul className="space-y-4">
            {items.map(({ f, handle, email }) => (
              <li key={f.id} className={`border-[3px] border-line p-3 ${f.status === "new" ? "bg-surface" : "bg-panel"}`}>
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-semibold">{FEEDBACK_KINDS[f.kind]}</span>
                  <span className="font-term text-base text-ink/70">
                    from {handle ? <Link href={`/u/${handle}`} className="underline">{handle}</Link> : admin ? email : "a member without a handle"} · {dateTimeFmt.format(f.createdAt)}
                    {f.page && (
                      <>
                        {" "}
                        · on{" "}
                        <Link href={f.page} className="underline">
                          {f.page}
                        </Link>
                      </>
                    )}
                  </span>
                </p>
                <h3 className="mt-1 font-semibold">{f.title}</h3>
                <p className="mt-1 text-sm whitespace-pre-wrap">{f.body}</p>
                {f.githubIssue === "pending" ? (
                  <p className="mt-2 font-term text-base text-ink/70">&gt; opening on GitHub…</p>
                ) : f.githubIssue ? (
                  <a href={f.githubIssue} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm underline">
                    GitHub issue ↗
                  </a>
                ) : (
                  github && <GithubIssueForm id={f.id} />
                )}
                <form action={saveFeedback} className="mt-3 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="id" value={f.id} />
                  <div>
                    <label htmlFor={`fs-${f.id}`} className="label block">
                      Status
                    </label>
                    <select id={`fs-${f.id}`} name="status" defaultValue={f.status} className="field mt-1 w-auto !py-1.5">
                      {(Object.keys(FEEDBACK_STATUSES) as FeedbackStatus[]).map((s) => (
                        <option key={s} value={s}>
                          {FEEDBACK_STATUSES[s]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-0 flex-1">
                    <label htmlFor={`fr-${f.id}`} className="label block">
                      Reply to the sender (optional)
                    </label>
                    <input id={`fr-${f.id}`} name="reply" defaultValue={f.reply ?? ""} maxLength={FEEDBACK_LIMITS.reply} className="field mt-1 !py-1.5" />
                  </div>
                  <button className="chip">SAVE</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Window>
    </div>
  );
}
