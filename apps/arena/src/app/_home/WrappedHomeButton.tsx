import Link from "next/link";
import { WrappedPxl } from "@/app/wrapped/_components/WrappedPxl";

/**
 * Playful arcade-ticket CTA button on the home screen featuring party-hat PXL,
 * inviting everyone (signed-in members & guests) to open PXL Rewind / Wrapped.
 */
export function WrappedHomeButton({
  year,
  handle,
}: {
  year: number;
  handle?: string | null;
}) {
  const shortYear = String(year).slice(-2);
  const href = handle ? `/wrapped/${year}/${encodeURIComponent(handle)}` : `/wrapped/${year}`;
  const label = handle ? `YOUR '${shortYear} WRAPPED` : `PSUT '${shortYear} WRAPPED`;

  return (
    <Link
      href={href}
      className="group relative inline-flex items-center gap-2 border-2 border-line bg-amber px-2.5 py-1.5 text-ink shadow-[3px_3px_0_0_var(--color-shadow)] transition-transform hover:-translate-y-0.5 hover:-rotate-1 hover:bg-amber/90 active:translate-y-0 active:rotate-0 motion-reduce:transition-none"
      aria-label={`Open PXL Rewind ${year} Wrapped`}
    >
      <span className="-my-1.5 flex shrink-0 items-center transition-transform group-hover:scale-110 motion-reduce:transition-none" aria-hidden>
        <WrappedPxl costume="eoy" mood="happy" size={24} animate />
      </span>
      <span className="border-l-2 border-dashed border-line/50 pl-2 flex items-center gap-1.5">
        <span className="font-pixel text-[9px] leading-none tracking-wide text-ink">
          <span className="mr-1 text-signal" aria-hidden>✦</span>
          {label}
        </span>
        <span className="border border-line bg-signal px-1 py-0.5 font-pixel text-[7px] leading-none text-white">
          NEW
        </span>
        <span
          className="font-pixel text-[9px] leading-none transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
          aria-hidden
        >
          ▶
        </span>
      </span>
    </Link>
  );
}
