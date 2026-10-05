import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { JoinForm } from "./JoinForm";

const ERRORS: Record<string, string> = {
  expired: "That QR code has expired. Scan the one on screen now, or type the current code.",
  limited: "Too many wrong codes from this network. Wait a few minutes.",
};

export default async function Home({ searchParams }: PageProps<"/">) {
  const { e } = await searchParams;
  const initialError = typeof e === "string" ? ERRORS[e] : undefined;
  return (
    <div className="grid items-center gap-10 md:grid-cols-[1fr_auto]">
      <div className="space-y-6">
        <h1 className="font-pixel text-xl leading-relaxed text-navy sm:text-2xl">
          How was <span className="text-acm">today&apos;s</span> lecture?
        </h1>
        <p className="max-w-prose text-base">
          Rate your problem-solving training in under a minute. Your review is{" "}
          <strong>100% anonymous</strong> — trainers only ever see totals and averages, and PXL keeps no record of
          who you are.
        </p>

        <Window title="JOIN.EXE" className="max-w-md">
          <JoinForm initialError={initialError} />
        </Window>
      </div>

      <div className="flex flex-col items-center gap-3">
        <div className="crt px-4 py-2 text-xl">
          <span>PXL: rate me plz</span>
          <span className="blink">_</span>
        </div>
        <Pxl size={200} mood="happy" />
      </div>
    </div>
  );
}
