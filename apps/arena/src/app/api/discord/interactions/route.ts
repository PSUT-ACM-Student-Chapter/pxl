import { after } from "next/server";
import { api } from "@/lib/discord";
import { type Interaction, quickReply, type Reply, slowReply, verifyInteraction } from "@/lib/discord-bot";

// POST /api/discord/interactions — Discord's "Interactions Endpoint URL" for
// the PXL bot. Every slash command and button press arrives here, signed by
// Discord; anything without a valid signature is refused.
//
// Discord wants an answer within 3 seconds, so commands that read the Arena's
// data answer "PXL is thinking…" first and the real reply is edited in after
// the response is sent (up to 15 minutes are allowed).

export const maxDuration = 60;

const PONG = 1;
const MESSAGE = 4;
const THINKING = 5;

export async function POST(request: Request) {
  const body = await request.text();
  const ok = await verifyInteraction(body, request.headers.get("x-signature-ed25519"), request.headers.get("x-signature-timestamp"));
  if (!ok) return new Response("Bad signature", { status: 401 });

  const interaction = JSON.parse(body) as Interaction;
  if (interaction.type === 1) return Response.json({ type: PONG });

  try {
    const quick = await quickReply(interaction);
    if (quick) return Response.json({ type: MESSAGE, data: quick });
  } catch (e) {
    console.error("[discord] quick reply failed", (e as Error).message);
    return Response.json({ type: MESSAGE, data: { flags: 64, content: "Something went wrong. Try again in a minute." } });
  }

  if (interaction.type !== 2) return Response.json({ type: MESSAGE, data: { flags: 64, content: "That button doesn't do anything anymore." } });

  after(async () => {
    let reply: Reply;
    try {
      reply = await slowReply(interaction);
    } catch (e) {
      console.error("[discord] command failed", interaction.data?.name, (e as Error).message);
      reply = { content: "Something went wrong. Try again in a minute." };
    }
    await api(`/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, {
      method: "PATCH",
      body: { ...reply, allowed_mentions: { parse: [] } },
    }).catch((e) => console.error("[discord] edit failed", (e as Error).message));
  });
  return Response.json({ type: THINKING });
}
