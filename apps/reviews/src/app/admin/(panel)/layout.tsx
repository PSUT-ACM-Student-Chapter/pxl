import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { moderationCount } from "@/lib/stats";
import { logout } from "../actions";

const link = "font-pixel text-xs text-navy hover:underline";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const me = await requireAdmin();
  const pending = await moderationCount();
  return (
    <div className="space-y-6">
      <nav className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Link href="/admin" className={link}>▣ DASHBOARD</Link>
        <Link href="/admin/moderation" className={`${link} ${pending ? "!text-signal" : ""}`}>
          ⚑ NEEDS REVIEW{pending > 0 && <span className="ml-1 bg-signal px-1.5 py-0.5 text-white">{pending}</span>}
        </Link>
        <Link href="/admin/log" className={link}>☰ ACTIVITY LOG</Link>
        <Link href="/admin/admins" className={link}>☺ ADMINS</Link>
        <Link href="/admin/test-accounts" className={link}>🧪 TEST ACCOUNTS</Link>
        <span className="ml-auto font-term text-lg">&gt; {me.name}</span>
        <form action={logout}>
          <button className="btn btn-ghost !px-3 !py-2 !text-[10px]">LOGOUT</button>
        </form>
      </nav>
      {children}
    </div>
  );
}
