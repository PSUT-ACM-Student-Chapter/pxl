import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { moderationCount } from "@/lib/stats";
import { logout } from "../actions";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  await requireAdmin();
  const pending = await moderationCount();
  return (
    <div className="space-y-6">
      <nav className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Link href="/admin" className="font-pixel text-xs text-navy hover:underline">
          ▣ DASHBOARD
        </Link>
        <Link
          href="/admin/moderation"
          className={`font-pixel text-xs hover:underline ${pending ? "text-signal" : "text-navy"}`}
        >
          ⚑ NEEDS REVIEW{pending > 0 && <span className="ml-1 bg-signal px-1.5 py-0.5 text-white">{pending}</span>}
        </Link>
        <form action={logout} className="ml-auto">
          <button className="btn btn-ghost !px-3 !py-2 !text-[10px]">LOGOUT</button>
        </form>
      </nav>
      {children}
    </div>
  );
}
