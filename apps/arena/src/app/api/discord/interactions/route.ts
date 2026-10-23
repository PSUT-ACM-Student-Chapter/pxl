import { after } from "next/server";
import { api, withArenaButton } from "@/lib/discord";
import { type Interaction, PRIVATE_COMMANDS, quickReply, type Reply, slowReply, verifyInteraction } from "@/lib/discord-bot";
import { pressButton } from "@/lib/discord-play";

// POST /api/discord/interactions — Discord's "Interactions Endpoint URL" for
// the PXL bot. Every slash command and button press arrives here, signed by
// Discord; anything without a valid signature is refused.
//
// Discord wants an answer within 3 seconds, so anything that reads the
// Arena's data (or asks Codeforces, like "I solved it") answers "PXL is
// thinking…" first and the real reply is edited in after the response is
// sent (Discord allows up to 15 minutes).

export const maxDuration = 60;

const PONG = 1;
const MESSAGE = 4;
const THINKING = 5;
const UPDATING = 6; // a button press: the message it's on will be edited
const PRIVATE = 64;

const hook = (i: Interaction, path = "/messages/@original") => `/webhooks/${i.application_id}/${i.token}${path}`;
const noPings = { allowed_mentions: { parse: [] } };

export async function POST(request: Request) {
  const body = await request.text();
  const ok = await verifyInteraction(body, request.headers.get("x-signature-ed25519"), request.headers.get("x-signature-timestamp"));
  if (!ok) return new Response("Bad signature", { status: 401 });

  const interaction = JSON.parse(body) as Interaction;
  if (interaction.type === 1) return Response.json({ type: PONG });

  try {
    const quick = await quickReply(interaction);
    if (quick) return Response.json({ type: MESSAGE, data: withArenaButton(quick) });
  } catch (e) {
    console.error("[discord] quick reply failed", (e as Error).message);
    return Response.json({ type: MESSAGE, data: withArenaButton({ flags: PRIVATE, content: "Something went wrong. Try again in a minute." }) });
  }

  const presser = interaction.member?.user ?? interaction.user;

  // A button press (quest, gimme, duel).
  if (interaction.type === 3 && presser) {
    after(async () => {
      const result = await pressButton(interaction.data?.custom_id ?? "", presser.id).catch((e: Error) => {
        console.error("[discord] button failed", interaction.data?.custom_id, e.message);
        return { whisper: "Something went wrong. Try again in a minute." };
      });
      if ("edit" in result && result.edit) await api(hook(interaction), { method: "PATCH", body: withArenaButton({ allowed_mentions: { parse: [] }, ...result.edit }) }).catch(() => {});
      if (result.whisper) await api(hook(interaction, ""), { method: "POST", body: withArenaButton({ content: result.whisper, flags: PRIVATE, ...noPings }) }).catch(() => {});
    });
    return Response.json({ type: UPDATING });
  }

  if (interaction.type !== 2) return Response.json({ type: MESSAGE, data: withArenaButton({ flags: PRIVATE, content: "That doesn't do anything anymore." }) });

  const isPrivate = PRIVATE_COMMANDS.has(interaction.data?.name ?? "");
  after(async () => {
    let reply: Reply;
    try {
      reply = await slowReply(interaction);
    } catch (e) {
      console.error("[discord] command failed", interaction.data?.name, (e as Error).message);
      reply = { content: "Something went wrong. Try again in a minute.", flags: PRIVATE };
    }
    // A public command that ended in an error (e.g. a /duel that can't start): show it to the sender only.
    if (!isPrivate && reply.flags === PRIVATE) {
      await api(hook(interaction), { method: "DELETE" }).catch(() => {});
      await api(hook(interaction, ""), { method: "POST", body: withArenaButton({ ...reply, ...noPings }) }).catch(() => {});
      return;
    }
    // Whether it's private was decided when deferring; an edit can't change it.
    const edit = withArenaButton({ ...noPings, ...reply, flags: undefined });
    await api(hook(interaction), { method: "PATCH", body: edit }).catch((e) => console.error("[discord] edit failed", (e as Error).message));
  });
  return Response.json({ type: THINKING, data: isPrivate ? { flags: PRIVATE } : {} });
}
