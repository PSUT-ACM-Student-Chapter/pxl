import Link from "next/link";
import { TestModeBanner } from "@/components/TestModeBanner";
import { hasReturnAdminSession, isTestAccount, requireAdmin } from "@/lib/auth";
import { currentAdminPolicy } from "@/lib/policy";
import { arenaPublicUrl } from "@/lib/sso";
import { moderationCount } from "@/lib/stats";
import { recentTestReactions } from "@/lib/test-accounts";
import { logout } from "../actions";

const link = "font-pixel text-xs text-navy hover:underline";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const me = await requireAdmin();
  const isTest = isTestAccount(me);
  const [policy, pending, hasReturn, reactions] = await Promise.all([
    currentAdminPolicy(),
    moderationCount(),
    isTest ? hasReturnAdminSession() : Promise.resolve(false),
    isTest ? recentTestReactions(me.testGroupId ?? me.id, 30) : Promise.resolve([]),
  ]);
  const nowMs = isTest ? new Date().getTime() : 0;
  const roleLabel = policy.roles.length ? ` (${policy.roles.map((r) => r.name).join(", ")})` : "";
  const arenaUrl = arenaPublicUrl();
  return (
    <div className="space-y-6">
      {isTest && me.testExpiresAt && (
        <TestModeBanner
          role="admin"
          name={me.name}
          groupId={me.testGroupId ?? me.id}
          expiresAtMs={me.testExpiresAt.getTime()}
          nowMs={nowMs}
          hasReturn={hasReturn}
          openCodes={[]}
          reactions={reactions.map((r) => ({
            id: r.id,
            kind: r.kind,
            action: r.action,
            summary: r.summary,
            at: r.at.toISOString(),
          }))}
        />
      )}
      <nav aria-label="Admin navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Link href="/admin" className={link}>▣ DASHBOARD</Link>
        {policy.can("moderation.manage") && (
          <Link href="/admin/moderation" className={`${link} ${pending ? "!text-signal" : ""}`}>
            ⚑ NEEDS REVIEW{pending > 0 && <span className="ml-1 bg-signal px-1.5 py-0.5 text-white">{pending}</span>}
          </Link>
        )}
        {policy.can("audit.view") && <Link href="/admin/log" className={link}>☰ ACTIVITY LOG</Link>}
        {policy.can("admins.manage") && <Link href="/admin/admins" className={link}>☺ ADMINS</Link>}
        {policy.can("policy.manage") && <Link href="/admin/policy" className={link}>⚿ POLICY</Link>}
        {policy.can("test_accounts.manage") && policy.canViewFeature("test_accounts") && (
          <Link href="/admin/test-accounts" className={link}>🧪 TEST ACCOUNTS</Link>
        )}
        <Link href="/admin/trash" className={link}>🗑 TRASH</Link>
        <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-2">
          <a
            href={arenaUrl}
            rel="noopener noreferrer"
            className="inline-flex min-h-8 items-center px-1.5 font-pixel text-[10px] text-ink/75 hover:text-navy hover:underline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-amber"
          >
            ← ARENA
          </a>
          <span aria-hidden="true" className="text-ink/30">|</span>
          <span className="font-term text-lg">&gt; {me.name}{roleLabel}</span>
          <form action={logout}>
            <button className="btn btn-ghost !px-3 !py-2 !text-[10px]">LOGOUT</button>
          </form>
        </div>
      </nav>
      {children}
    </div>
  );
}
