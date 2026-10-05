import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { logout } from "../actions";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  await requireAdmin();
  return (
    <div className="space-y-6">
      <nav className="flex items-center gap-3">
        <Link href="/admin" className="font-pixel text-xs text-navy hover:underline">
          ▣ DASHBOARD
        </Link>
        <form action={logout} className="ml-auto">
          <button className="btn btn-ghost !px-3 !py-2 !text-[10px]">LOGOUT</button>
        </form>
      </nav>
      {children}
    </div>
  );
}
