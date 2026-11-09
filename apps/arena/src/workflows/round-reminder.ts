import { sleep } from "workflow";
import { remindRound } from "@/lib/discord";

// A contest round's 1-hour reminder: a durable workflow (Vercel Workflow) that
// sleeps until an hour before the round, for free, then posts in
// #contest-announcements. It looks again after every sleep, so a round that
// moves is followed and a cancelled one is dropped. Started once per round by
// the sync (scheduleReminders in src/lib/discord.ts).

export async function roundReminder(key: string) {
  "use workflow";
  // A round rarely moves more than a few times; the cap keeps a bad loop cheap.
  for (let i = 0; i < 20; i++) {
    const next = await checkRound(key);
    if (!next) return;
    await sleep(new Date(next.sleepUntil));
  }
}

async function checkRound(key: string) {
  "use step";
  return remindRound(key);
}
