import Link from "next/link";
import { requireTrainer } from "@/lib/auth";
import { trainerLogout } from "../actions";

export default async function TrainerLayout({ children }: LayoutProps<"/trainer">) {
  const me = await requireTrainer();
  return (
    <div className="space-y-6">
      <nav className="flex items-center gap-3">
        <Link href="/trainer" className="font-pixel text-xs text-navy hover:underline">▣ MY LECTURES</Link>
        <span className="ml-auto font-term text-lg">&gt; {me.name}</span>
        <form action={trainerLogout}>
          <button className="btn btn-ghost !px-3 !py-2 !text-[10px]">LOGOUT</button>
        </form>
      </nav>
      {children}
    </div>
  );
}
