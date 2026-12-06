import Link from "next/link";
import { PaginationLinks } from "@/components/PaginationLinks";
import { Window } from "@/components/Window";
import { allowlistEntries, memberKindsWithUsage } from "@/lib/admin";
import { paginate } from "@/lib/pagination";
import { dayKey } from "@/lib/scoring";
import { removeFromAllowlist } from "../actions";
import { AllowEditForm, AllowForm, ConfirmButton, KindEditForm, KindForm } from "../forms";
import { fullDateFmt } from "@/components/format";

const ALLOWLIST_PER_PAGE = 25;

/** The allowlist: people without a @std.psut.edu.jo email who may sign in, by type and with an optional end date. */
export async function Access({ kind, page = 1 }: { kind: string; page?: number }) {
  const [entries, kinds] = await Promise.all([allowlistEntries(), memberKindsWithUsage()]);
  const choices = kinds.filter((k) => k.slug !== "student");
  const label = (slug: string) => kinds.find((k) => k.slug === slug)?.label ?? slug;
  const shown = kind ? entries.filter((e) => e.kind === kind) : entries;
  const paged = paginate(shown, page, ALLOWLIST_PER_PAGE);
  const now = new Date();
  const pageHref = (p: number) => {
    const q = new URLSearchParams({ section: "people", tab: "access" });
    if (kind) q.set("kind", kind);
    if (p > 1) q.set("page", String(p));
    return `/admin?${q}`;
  };

  return (
    <div className="space-y-6">
      <Window title="ALLOW_SOMEONE.EXE">
        <p className="mb-3 text-sm">
          PSUT students sign in with their @std.psut.edu.jo Google account. Anyone else (graduates, trainers, guests from other universities…) needs to be
          added here first, with a type. Need a type that isn&apos;t listed?{" "}
          <Link href="/admin?section=people&tab=kinds" className="chip align-middle">
            + CREATE A TYPE
          </Link>
        </p>
        <AllowForm kinds={choices} />
      </Window>

      <Window title={`ALLOWLIST (${entries.length})`}>
        <nav aria-label="Filter by type" className="mb-3 flex flex-wrap gap-2">
          <Link href="/admin?section=people&tab=access" aria-current={!kind ? "true" : undefined} className={`chip ${!kind ? "!bg-navy !text-paper" : ""}`}>
            ALL ({entries.length})
          </Link>
          {choices.map((k) => (
            <Link
              key={k.slug}
              href={`/admin?section=people&tab=access&kind=${k.slug}`}
              aria-current={kind === k.slug ? "true" : undefined}
              className={`chip ${kind === k.slug ? "!bg-navy !text-paper" : ""}`}
            >
              {k.label.toUpperCase()} ({k.allowlisted})
            </Link>
          ))}
        </nav>

        {shown.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; nobody here yet.</p>
        ) : (
          <>
            <ul className="divide-y-2 divide-ink/10">
              {paged.items.map((e) => {
                const expired = Boolean(e.expiresAt && e.expiresAt <= now);
                return (
                  <li key={e.email} className="py-2.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <span className="min-w-0 flex-1 break-all font-semibold">{e.email}</span>
                      <span className="flex flex-wrap gap-1.5 font-pixel text-[7px] leading-relaxed">
                        <span className="bg-sky px-1.5 py-0.5">{label(e.kind).toUpperCase()}</span>
                        {expired ? (
                          <span className="bg-signal px-1.5 py-0.5 text-white">EXPIRED {fullDateFmt.format(e.expiresAt!).toUpperCase()}</span>
                        ) : e.expiresAt ? (
                          <span className="bg-amber px-1.5 py-0.5">UNTIL {fullDateFmt.format(e.expiresAt).toUpperCase()}</span>
                        ) : (
                          <span className="bg-panel px-1.5 py-0.5">NO END DATE</span>
                        )}
                        {e.joined ? (
                          <span className="bg-phosphor px-1.5 py-0.5">JOINED{e.joinedHandle ? ` · ${e.joinedHandle}` : ""}</span>
                        ) : (
                          <span className="bg-beige px-1.5 py-0.5">NOT SIGNED IN YET</span>
                        )}
                      </span>
                    </div>
                    {e.note && <p className="text-xs text-ink/75">{e.note}</p>}
                    <div className="mt-2 flex flex-wrap items-start gap-2">
                      <details className="min-w-0 flex-1">
                        <summary className="chip">EDIT</summary>
                        <AllowEditForm entry={{ email: e.email, kind: e.kind, note: e.note, expires: e.expiresAt ? dayKey(e.expiresAt) : "" }} kinds={choices} />
                      </details>
                      <form action={removeFromAllowlist}>
                        <input type="hidden" name="email" value={e.email} />
                        <ConfirmButton message={`Remove ${e.email}? ${e.joined ? "They're signed out and can't sign back in." : ""}`}>REMOVE</ConfirmButton>
                      </form>
                    </div>
                  </li>
                );
              })}
            </ul>
            <PaginationLinks
              page={paged.page}
              total={paged.total}
              pageSize={ALLOWLIST_PER_PAGE}
              hrefFor={pageHref}
              itemLabel="entries"
            />
          </>
        )}
      </Window>
    </div>
  );
}

/** Member types: rename the built-in ones, create your own (guest, other university, mentor…), delete unused ones. */
export async function Kinds() {
  const kinds = await memberKindsWithUsage();
  return (
    <div className="space-y-6">
      <Window title="NEW_TYPE.EXE">
        <p className="mb-3 text-sm">
          Types describe who someone is when they aren&apos;t a PSUT student: shown on their profile and used to filter the allowlist and members.
        </p>
        <KindForm />
      </Window>
      <Window title={`MEMBER_TYPES (${kinds.length})`}>
        <ul className="divide-y-2 divide-ink/10">
          {kinds.map((k) => (
            <li key={k.slug} className="py-3">
              <p className="mb-2 flex flex-wrap items-baseline gap-x-2">
                <span className="font-pixel text-[9px]">{k.label.toUpperCase()}</span>
                <code className="bg-beige/60 px-1 text-xs">{k.slug}</code>
                {k.builtIn && <span className="bg-panel px-1.5 py-0.5 font-pixel text-[7px]">BUILT-IN</span>}
                <span className="font-term text-base text-ink/75">
                  {k.members} member{k.members === 1 ? "" : "s"} · {k.allowlisted} allowlisted
                </span>
                {k.members > 0 && (
                  <Link href={`/admin?section=people&tab=members&kind=${k.slug}`} className="chip ml-auto">
                    SEE MEMBERS ▶
                  </Link>
                )}
              </p>
              <KindEditForm kind={k} />
            </li>
          ))}
        </ul>
      </Window>
    </div>
  );
}
