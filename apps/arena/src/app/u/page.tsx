import type { Metadata } from "next";
import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { rankInk } from "@/lib/scoring";
import { HANDLE_RE } from "@/lib/cf";
import { findPlayers } from "@/lib/search";

export const metadata: Metadata = { title: "Find a player · PXL Arena" };

/**
 * FIND A PLAYER: search Arena members by Codeforces handle, name or Discord
 * username. Anyone on Codeforces (member or not) can also be looked up by
 * handle: that opens what they've solved (the old "Stalk").
 */
export default async function FindPlayersPage({ searchParams }: PageProps<"/u">) {
  await requireUser();
  const raw = (await searchParams).q;
  const q = typeof raw === "string" ? raw.trim().slice(0, 60) : "";
  const players = q.length >= 2 ? await findPlayers(q) : [];
  // The query as a Codeforces handle (without a leading @), if it can be one.
  const cfHandle = q.replace(/^@/, "");
  const cfHandleOk = HANDLE_RE.test(cfHandle) ? cfHandle : null;

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="wow" size={56} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">FIND A PLAYER</h1>
          <p className="font-term text-xl text-acm-dark">&gt; search the Arena by Codeforces handle, name or Discord username, or see what any Codeforces user has solved.</p>
        </div>
      </div>

      <form method="get" action="/u" className="flex flex-wrap gap-2" role="search" data-tour="find-search">
        <label htmlFor="player-q" className="sr-only">Handle, name or Discord username</label>
        <input id="player-q" name="q" type="search" defaultValue={q} autoFocus minLength={2} maxLength={60} placeholder="tourist, @discord_name…" className="field min-w-0 flex-1 sm:max-w-md" />
        <button className="btn">🔍 SEARCH</button>
      </form>

      {q.length >= 2 && (
        <Window title={`RESULTS (${players.length})`}>
          {players.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; nobody on the Arena matches &quot;{q}&quot;. try part of their handle or name.</p>
          ) : (
            <ul className="divide-y-2 divide-ink/10">
              {players.map((p) => (
                <li key={p.handle}>
                  <Link href={`/u/${encodeURIComponent(p.handle)}`} className="flex flex-wrap items-center gap-3 px-1 py-2 hover:bg-beige/60">
                    <Avatar seed={p.handle} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold" style={{ color: rankInk(p.rating) }}>
                        {p.handle}
                      </span>
                      <span className="block truncate text-sm text-ink/75">
                        {p.name}
                        {p.batch ? ` · batch ${p.batch}` : ""}
                        {p.discord ? ` · Discord @${p.discord}` : ""}
                      </span>
                    </span>
                    <span className="font-term text-lg">{p.rating ?? "unrated"}</span>
                    <span className="chip">PROFILE ▶</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {/* Not on the Arena? Codeforces still knows what they solved. */}
          {cfHandleOk && !players.some((p) => p.handle.toLowerCase() === cfHandleOk.toLowerCase()) && (
            <p className="mt-4 flex flex-wrap items-center gap-2 border-t-2 border-ink/10 pt-3 text-sm">
              Looking for Codeforces user <strong>{cfHandleOk}</strong>?
              <Link href={`/stalk?handle=${encodeURIComponent(cfHandleOk)}`} className="chip">
                SEE WHAT THEY SOLVED ▶
              </Link>
            </p>
          )}
        </Window>
      )}
    </div>
  );
}
