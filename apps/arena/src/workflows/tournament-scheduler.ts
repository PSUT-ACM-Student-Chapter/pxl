import { sleep } from "workflow";
import { processDueTournamentSlots } from "@/lib/tournaments";

// Durable Vercel Workflow for a tournament's schedule: sleeps until registration
// closes (to auto-lock & seed) and until each scheduled round slot (to spawn
// Arena duels and post Discord updates). Safe to re-check after every wake-up.

export async function tournamentScheduler(tournamentId: string) {
  "use workflow";
  for (let i = 0; i < 40; i++) {
    const next = await stepProcess(tournamentId);
    if (!next) return;
    await sleep(new Date(next.sleepUntil));
  }
}

async function stepProcess(tournamentId: string) {
  "use step";
  return processDueTournamentSlots(tournamentId);
}
