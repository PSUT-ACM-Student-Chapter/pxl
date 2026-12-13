import Link from "next/link";
import { PandaSprite } from "@/components/PandaSprite";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";

export default function NotFound() {
  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <div className="flex items-end justify-center gap-4">
        <Pxl mood="wow" size={140} />
        <span title="Bo (ICPC 2018 Beijing)" className="mb-1">
          <PandaSprite pose="sit" size={62} />
        </span>
      </div>
      <Window title="ERR_404" className="max-w-md">
        <p className="font-term text-2xl">&gt; nothing here. wrong handle or link?</p>
        <p className="mt-2 font-mono text-xs text-ink/60">
          🐼 Bo: took a wrong turn on the way to Beijing?
        </p>
        <Link href="/" className="btn btn-ghost mt-5">◀ BACK</Link>
      </Window>
    </div>
  );
}
