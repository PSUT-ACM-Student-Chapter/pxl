import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { getFile } from "@/lib/ide-files";
import { sameOrigin } from "@/lib/origin";
import { askPxl, pxlHearts, pxlLock } from "@/lib/pxl";
import { PXL_LIMITS } from "@/lib/pxl-core";

// POST /api/pxl — Ask PXL in the IDE: { fileId, mode, language, code, question | diagnostic | test | selection, history }.
// GET /api/pxl?fileId= — hearts left and whether PXL can help with that file right now.

export const maxDuration = 60;

const text = (max: number) => z.string().max(max);
const body = z.object({
  fileId: z.string().uuid(),
  mode: z.enum(["chat", "explain", "hint", "selection"]),
  language: z.enum(["cpp", "java", "python"]),
  code: text(PXL_LIMITS.code),
  question: text(PXL_LIMITS.message).optional(),
  diagnostic: z.object({ line: z.number().int().min(1).max(100_000), message: text(1000) }).optional(),
  test: z.object({ input: text(PXL_LIMITS.test), expected: text(PXL_LIMITS.test), got: text(PXL_LIMITS.test), verdict: text(40), stderr: text(PXL_LIMITS.test).optional() }).optional(),
  selection: text(PXL_LIMITS.code).optional(),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: text(PXL_LIMITS.message * 2), sig: z.string().max(100).optional() }))
    .max(PXL_LIMITS.history)
    .optional(),
});

async function member() {
  const me = await currentUser();
  return me?.cfHandle ? me : null;
}

// Reading your hearts changes nothing, so it needs no Origin check (browsers
// don't send Origin on same-site GETs); asking does.
export async function GET(request: Request) {
  const me = await member();
  if (!me) return Response.json({ ok: false, error: "Sign in first." }, { status: 401 });
  const fileId = new URL(request.url).searchParams.get("fileId") ?? "";
  const file = await getFile(fileId, me.id);
  const [hearts, lock] = await Promise.all([pxlHearts(me.id), pxlLock(me.id, file?.problemKey ?? null, file ? [file.title, file.code] : [])]);
  return Response.json({ ok: true, ...hearts, lock }, { headers: { "cache-control": "private, no-store" } });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ ok: false, error: "Forbidden." }, { status: 403 });
  const me = await member();
  if (!me) return Response.json({ ok: false, error: "Sign in and link your Codeforces handle to ask PXL." }, { status: 401 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ ok: false, error: "That question or code is too long." }, { status: 400 });
  const { fileId, ...r } = parsed.data;
  if (r.mode === "chat" && !r.question?.trim()) return Response.json({ ok: false, error: "Ask PXL something first." }, { status: 400 });
  // The file decides which problem this is (for the Daily Gud lock); it must be yours.
  const file = await getFile(fileId, me.id);
  if (!file) return Response.json({ ok: false, error: "That file isn't yours." }, { status: 403 });
  const answer = await askPxl(me.id, { ...r, problem: file.problemKey }, file.title);
  return answer.ok ? Response.json(answer) : Response.json({ ok: false, error: answer.error }, { status: answer.status });
}
