import type { Metadata } from "next";
import { liveTick, liveView } from "@/lib/live";
import { LiveTerminal } from "./LiveTerminal";

export const metadata: Metadata = { title: "LIVE · PXL Arena" };

export default async function LivePage() {
  await liveTick().catch(() => {});
  const view = await liveView();
  return (
    <div data-tour="live">
      <LiveTerminal initial={view} />
    </div>
  );
}
