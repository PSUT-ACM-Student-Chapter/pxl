import { after } from "next/server";
import { api, withArenaButton } from "@/lib/discord";
import { type Interaction, PRIVATE_COMMANDS, quickReply, type Reply, slowReply, verifyInteraction } from "@/lib/discord-bot";
import { type ButtonResult, pressButton } from "@/lib/discord-play";

// POST /api/discord/interactions — Discord's "Interactions Endpoint URL" for
// the PXL bot. Every slash command and button press arrives here, signed by
// Discord; anything without a valid signature is refused.
//
// Discord wants an answer within 3 seconds. We start working right away and
// answer directly if we're done within ~2.2 s (most commands are). Otherwise
// we answer "PXL is thinking…" and edit the real reply in afterwards
// (Discord allows up to 15 minutes), e.g. when Codeforces is slow.

export const maxDuration = 60;

const PONG = 1;
const MESSAGE = 4;
const THINKING = 5;
const UPDATING = 6; // a button press; its message will be edited
const UPDATE_NOW = 7; // a button press answered by editing its message right away
const PRIVATE = 64;
const DIRECT_MS = 2200;

const hook = (i: Interaction, path = "/messages/@original") => `/webhooks/${i.application_id}/${i.token}${path}`;
const noPings = { allowed_mentions: { parse: [] } };
const oops = "Something went wrong. Try again in a minute.";

/** Wait for `work` up to `ms`; null if it's still running (it keeps running). */
async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Edit the "thinking…" message into the reply. If Discord refuses it (e.g. a
 * bad button), try again with the text only, so nobody is left on "thinking".
 */
async function editOriginal(i: Interaction, reply: Reply) {
  try {
    await api(hook(i), { method: "PATCH", body: withArenaButton({ ...noPings, ...reply, flags: undefined }) });
  } catch (e) {
    console.error("[discord] edit failed, retrying without buttons", i.data?.name ?? i.data?.custom_id, (e as Error).message);
    await api(hook(i), { method: "PATCH", body: withArenaButton({ ...noPings, ...reply, components: [], flags: undefined }) }).catch((e2) =>
      console.error("[discord] edit failed again", (e2 as Error).message),
    );
  }
}

const log = (what: string, i: Interaction) => console.log(`[discord] ${what} ${i.data?.name ?? i.data?.custom_id ?? `type ${i.type}`}`);

export async function POST(request: Request) {
  const body = await request.text();
  const ok = await verifyInteraction(body, request.headers.get("x-signature-ed25519"), request.headers.get("x-signature-timestamp"));
  if (!ok) return new Response("Bad signature", { status: 401 });

  const interaction = JSON.parse(body) as Interaction;
  if (interaction.type === 1) return Response.json({ type: PONG });

  try {
    const quick = await quickReply(interaction);
    if (quick) {
      log("quick", interaction);
      return Response.json({ type: MESSAGE, data: withArenaButton(quick) });
    }
  } catch (e) {
    console.error("[discord] quick reply failed", (e as Error).message);
    return Response.json({ type: MESSAGE, data: withArenaButton({ flags: PRIVATE, content: oops }) });
  }

  const presser = interaction.member?.user ?? interaction.user;

  // A button press (quest, gimme, duel).
  if (interaction.type === 3 && presser) {
    const work: Promise<ButtonResult> = pressButton(interaction.data?.custom_id ?? "", presser.id).catch((e: Error) => {
      console.error("[discord] button failed", interaction.data?.custom_id, e.message);
      return { whisper: oops };
    });
    // A public message the press creates (e.g. a gitgud started from /gimme), posted after the response.
    const announce = (r: ButtonResult) =>
      r.announce &&
      after(() =>
        api(hook(interaction, ""), { method: "POST", body: withArenaButton({ ...noPings, ...r.announce }) }).catch((e) => console.error("[discord] announce failed", (e as Error).message)),
      );
    const done = await within(work, DIRECT_MS);
    if (done) {
      log("button direct", interaction);
      announce(done);
      if (done.edit) return Response.json({ type: UPDATE_NOW, data: withArenaButton({ ...noPings, ...done.edit }) });
      return Response.json({ type: MESSAGE, data: withArenaButton({ content: done.whisper ?? oops, flags: PRIVATE, ...noPings }) });
    }
    log("button deferred", interaction);
    after(async () => {
      const result = await work;
      if (result.edit) await editOriginal(interaction, result.edit);
      if (result.whisper) await api(hook(interaction, ""), { method: "POST", body: withArenaButton({ content: result.whisper, flags: PRIVATE, ...noPings }) }).catch((e) => console.error("[discord] whisper failed", (e as Error).message));
      if (result.announce) await api(hook(interaction, ""), { method: "POST", body: withArenaButton({ ...noPings, ...result.announce }) }).catch((e) => console.error("[discord] announce failed", (e as Error).message));
      log("button finished", interaction);
    });
    return Response.json({ type: UPDATING });
  }

  if (interaction.type !== 2) return Response.json({ type: MESSAGE, data: withArenaButton({ flags: PRIVATE, content: "That doesn't do anything anymore." }) });

  // A slash command.
  const isPrivate = PRIVATE_COMMANDS.has(interaction.data?.name ?? "");
  const work: Promise<Reply> = slowReply(interaction).catch((e: Error) => {
    console.error("[discord] command failed", interaction.data?.name, e.message);
    return { content: oops, flags: PRIVATE };
  });
  const done = await within(work, DIRECT_MS);
  if (done) {
    log("command direct", interaction);
    // Private if the command is, or if it's an error from a public command (only the sender sees it).
    const flags = isPrivate || done.flags === PRIVATE ? PRIVATE : undefined;
    return Response.json({ type: MESSAGE, data: withArenaButton({ ...noPings, ...done, flags }) });
  }

  log("command deferred", interaction);
  after(async () => {
    const reply = await work;
    // A public command that ended in an error (e.g. a /duel that can't start): show it to the sender only.
    if (!isPrivate && reply.flags === PRIVATE) {
      await api(hook(interaction), { method: "DELETE" }).catch(() => {});
      await api(hook(interaction, ""), { method: "POST", body: withArenaButton({ ...reply, ...noPings }) }).catch((e) => console.error("[discord] follow-up failed", (e as Error).message));
    } else {
      // Whether it's private was decided when deferring; an edit can't change it.
      await editOriginal(interaction, reply);
    }
    log("command finished", interaction);
  });
  return Response.json({ type: THINKING, data: isPrivate ? { flags: PRIVATE } : {} });
}
