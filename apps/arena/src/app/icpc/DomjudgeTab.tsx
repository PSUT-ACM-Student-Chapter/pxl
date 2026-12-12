import Link from "next/link";
import { syncJudgeCloudflareAction } from "@/app/admin/policy-actions";
import { dateTimeFmt } from "@/components/format";
import { Window } from "@/components/Window";
import { getLastCloudflareSync, isCloudflareAccessConfigured, listAuthorizedJudgeUsers } from "@/lib/judge-access";
import { resolveArenaUrl, resolveDomjudgeUrl } from "@/lib/judge-auth";

/** DOMjudge Jury portal launchpad, Defense-in-Depth status (Cloudflare Access + Traefik ForwardAuth), and authorized accounts. */
export async function DomjudgeTab({ canManagePolicy, err }: { canManagePolicy: boolean; err?: string }) {
  const domjudgeUrl = resolveDomjudgeUrl();
  const arenaUrl = resolveArenaUrl();
  const forwardAuthSecretSet = (process.env.JUDGE_FORWARDAUTH_SECRET?.trim().length ?? 0) >= 16;
  const forwardAuthReady = Boolean(domjudgeUrl && arenaUrl && forwardAuthSecretSet);
  const cfConfigured = isCloudflareAccessConfigured();
  const [authorized, lastSync] = canManagePolicy
    ? await Promise.all([listAuthorizedJudgeUsers(), getLastCloudflareSync()])
    : [null, null];

  const lastSyncMs = lastSync ? Date.parse(lastSync.syncedAt) : Number.NaN;
  const lastSyncLabel = Number.isFinite(lastSyncMs) ? dateTimeFmt.format(lastSyncMs) : null;

  return (
    <div className="space-y-6">
      {err === "test_account" && (
        <div className="border-[3px] border-signal bg-signal/10 px-4 py-3 font-term text-lg text-signal">
          &gt; ephemeral test accounts cannot sign into production DOMjudge. switch back to your real account first.
        </div>
      )}

      <Window title="DOMJUDGE JURY PORTAL">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-56 flex-1 space-y-1">
            <p className="text-sm">
              Protected by two layers: <strong>Cloudflare Access</strong> at the edge and <strong>Arena ForwardAuth</strong> checking your live{" "}
              <code className="font-mono text-xs">judge.access</code> policy on every request.
            </p>
            {domjudgeUrl ? (
              <p className="font-term text-lg text-acm-dark">&gt; target: {domjudgeUrl}/jury</p>
            ) : (
              <p className="font-term text-lg text-signal">
                &gt; not configured yet: set <code className="font-mono text-xs">DOMJUDGE_URL=https://judge.psutacm.com</code> in Coolify.
              </p>
            )}
          </div>
          {domjudgeUrl ? (
            <a href="/api/judge-auth/login?next=/jury" target="_blank" rel="noreferrer" className="btn">
              OPEN DOMJUDGE JURY ▶
            </a>
          ) : (
            <span className="border-[3px] border-line bg-panel px-3 py-2 font-pixel text-[9px] text-ink/50">UNCONFIGURED</span>
          )}
        </div>
      </Window>

      {canManagePolicy && authorized && (
        <>
          <Window title="DEFENSE IN DEPTH STATUS">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2 border-[3px] border-line bg-surface p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-pixel text-[9px] tracking-wider text-title">LAYER 1 · CLOUDFLARE ACCESS</span>
                  <span
                    className={`border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${
                      cfConfigured ? "bg-phosphor text-console" : "bg-amber text-console"
                    }`}
                  >
                    {cfConfigured ? "CONFIGURED" : "ENV MISSING"}
                  </span>
                </div>
                <p className="text-sm text-ink/80">
                  Auto-syncs authorized emails to your Cloudflare Zero Trust Reusable Policy whenever roles or bans change.
                </p>
                {cfConfigured ? (
                  <div className="space-y-2 pt-1">
                    {lastSync ? (
                      <p className={`font-term text-base ${lastSync.ok ? "text-acm-dark" : "text-signal"}`}>
                        &gt; {lastSync.ok ? `synced ${lastSync.count} email${lastSync.count === 1 ? "" : "s"}` : `last sync failed: ${lastSync.error}`}
                        {lastSyncLabel ? ` · ${lastSyncLabel} Amman` : ""}
                      </p>
                    ) : (
                      <p className="font-term text-base text-ink/70">&gt; not synced yet — press below to push the initial list.</p>
                    )}
                    <form action={syncJudgeCloudflareAction}>
                      <button type="submit" className="btn">
                        SYNC TO CLOUDFLARE NOW ↻
                      </button>
                    </form>
                  </div>
                ) : (
                  <p className="font-mono text-xs text-ink/75">
                    Set <code>CF_ACCOUNT_ID</code>, <code>CF_ACCESS_POLICY_ID</code>, and <code>CF_API_TOKEN</code> in Coolify.
                  </p>
                )}
              </div>

              <div className="space-y-2 border-[3px] border-line bg-surface p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-pixel text-[9px] tracking-wider text-title">LAYER 2 · ARENA FORWARDAUTH</span>
                  <span
                    className={`border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${
                      forwardAuthReady ? "bg-phosphor text-console" : "bg-amber text-console"
                    }`}
                  >
                    {forwardAuthReady ? "READY" : "ENV MISSING"}
                  </span>
                </div>
                <p className="text-sm text-ink/80">
                  Traefik verifies <code className="font-mono text-xs">/api/judge-auth/verify</code> with a host-only{" "}
                  <code className="font-mono text-xs">judge_session</code> cookie (keeping <code className="font-mono text-xs">reviews.psutacm.com</code>{" "}
                  strictly anonymous).
                </p>
                {!forwardAuthReady ? (
                  <p className="font-mono text-xs text-ink/75">
                    Set <code>DOMJUDGE_URL</code>, <code>NEXT_PUBLIC_APP_URL</code>, and <code>JUDGE_FORWARDAUTH_SECRET</code> (16+ chars) in Coolify.
                  </p>
                ) : (
                  <p className="font-term text-base text-ink/75">
                    &gt; removing a role, banning, or clicking &ldquo;sign out everywhere&rdquo; revokes DOMjudge access immediately.
                  </p>
                )}
              </div>
            </div>
          </Window>

          <Window title={`AUTHORIZED JURY ACCOUNTS (${authorized.emails.length})`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-ink/80">
                Anyone with a role granting <code className="font-mono text-xs">judge.access</code> (plus admins and{" "}
                <code className="font-mono text-xs">ADMIN_EMAILS</code>). Banned and test accounts are excluded automatically.
              </p>
              <div className="flex flex-wrap gap-2">
                <Link href="/admin?section=policy&tab=roles" className="btn">
                  EDIT ROLES
                </Link>
                <Link href="/admin?section=people&tab=members" className="btn">
                  ASSIGN MEMBERS
                </Link>
              </div>
            </div>

            {authorized.members.length === 0 && authorized.pendingBootstrapEmails.length === 0 ? (
              <p className="font-term text-lg text-ink/70">&gt; no authorized accounts matched yet.</p>
            ) : (
              <ul className="divide-y-2 divide-line/20 border-[3px] border-line bg-surface">
                {authorized.members.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <span className="font-bold">{m.cfHandle ?? m.name}</span>{" "}
                      <span className="font-mono text-xs text-ink/70">{m.email}</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {m.roles.map((r) => (
                        <span key={r} className="border-2 border-line bg-panel px-2 py-0.5 font-pixel text-[8px] uppercase">
                          {r}
                        </span>
                      ))}
                      {m.bootstrapAdmin && (
                        <span className="border-2 border-line bg-console px-2 py-0.5 font-pixel text-[8px] text-paper">
                          BOOTSTRAP
                        </span>
                      )}
                    </div>
                  </li>
                ))}
                {authorized.pendingBootstrapEmails.map((email) => (
                  <li key={email} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <span className="font-mono text-xs text-ink/80">{email}</span>{" "}
                      <span className="font-term text-sm text-ink/60">(not signed into Arena yet)</span>
                    </div>
                    <span className="border-2 border-line bg-console px-2 py-0.5 font-pixel text-[8px] text-paper">
                      BOOTSTRAP
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Window>
        </>
      )}
    </div>
  );
}
