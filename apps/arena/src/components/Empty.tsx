import Link from "next/link";
import { EmptyStateCat } from "./CatCompanions";
import { Pxl } from "./Pxl";

/**
 * "Nothing here yet", said by PXL, with the next step as a button when there
 * is one, so an empty page always points somewhere.
 */
export function Empty({ children, action, mood = "idle" }: { children: React.ReactNode; action?: { href: string; label: string }; mood?: "idle" | "happy" | "sleep" }) {
  return (
    <div className="flex flex-wrap items-center gap-4 py-2">
      <div className="flex items-end gap-1.5">
        <Pxl size={52} mood={mood} />
        <EmptyStateCat mood={mood} />
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-term text-xl text-ink/75">&gt; {children}</p>
        {action && (
          <Link href={action.href} className="chip">
            {action.label}
          </Link>
        )}
      </div>
    </div>
  );
}
