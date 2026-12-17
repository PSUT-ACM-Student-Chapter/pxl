import type { Metadata } from "next";
import Link from "next/link";
import { JudgeEntryClient } from "./JudgeEntryClient";

export const metadata: Metadata = {
  title: "Judge Room Entry · PXL Arena",
  description: "Enter an ICPC Judge Room Code to request access on a laptop or shared lab PC.",
};

export default function JudgeRoomEntryPage() {
  return (
    <div className="mx-auto max-w-md py-8 sm:py-14">
      <div className="border-2 border-line bg-panel p-6 shadow-pixel sm:p-8 space-y-6">
        <div className="space-y-1.5 border-b-2 border-line/25 pb-4">
          <p className="font-mono text-xs font-bold uppercase tracking-wider text-acm-dark">
            ⚖️ ICPC JUDGE ROOM ENTRY
          </p>
          <h1 className="font-pixel text-lg leading-relaxed text-title">JOIN AS JUDGE</h1>
          <p className="font-term text-sm text-ink/75">
            Works on personal laptops, alumni/faculty Google accounts, and shared lab PCs (no Google sign-in required).
          </p>
        </div>

        <JudgeEntryClient />

        <div className="border-t border-line/20 pt-3 flex items-center justify-between gap-2 font-mono text-[11px] text-ink/65">
          <span>Approval required before access is granted.</span>
          <Link href="/icpc" className="font-bold text-acm-dark hover:underline shrink-0">
            ICPC Hub →
          </Link>
        </div>
      </div>
    </div>
  );
}
