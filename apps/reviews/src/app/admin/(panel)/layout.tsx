import Link from "next/link";
import { TestModeBanner } from "@/components/TestModeBanner";
import { hasReturnAdminSession, isTestAccount, requireAdmin } from "@/lib/auth";
import { currentAdminPolicy } from "@/lib/policy";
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
      <nav className="flex flex-wrap items-center gap-x-5 gap-y-2">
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
        <span className="ml-auto font-term text-lg">&gt; {me.name}{roleLabel}</span>
        <form action={logout}>
          <button className="btn btn-ghost !px-3 !py-2 !text-[10px]">LOGOUT</button>
        </form>
      </nav>
      {children}
    </div>
  );
}
