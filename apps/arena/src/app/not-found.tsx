import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";

export default function NotFound() {
  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <Pxl mood="wow" size={140} />
      <Window title="ERR_404" className="max-w-md">
        <p className="font-term text-2xl">&gt; nothing here. wrong handle or link?</p>
        <Link href="/" className="btn btn-ghost mt-5">◀ BACK</Link>
      </Window>
    </div>
  );
}
