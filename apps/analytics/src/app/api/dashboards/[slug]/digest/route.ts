import { NextResponse } from "next/server";
import { readJsonObject, requireApiStaffUser, verifySameOriginRequest } from "@/lib/api-auth";
import { updateDashboardDigestSettings } from "@/lib/digests";

const NO_STORE = { "Cache-Control": "no-store" };

/** PATCH /api/dashboards/[slug]/digest — configure weekly Discord webhook digest schedule. */
export async function PATCH(request: Request, ctx: { params: Promise<{ slug: string }> }) {
  const csrf = verifySameOriginRequest(request);
  if (csrf) return csrf;

  const auth = await requireApiStaffUser("analytics.dashboards");
  if (!auth.ok) return auth.response;

  if (!auth.user.access.featuresEnabled["analytics.digests"]) {
    return NextResponse.json(
      { error: "Weekly Discord digests are currently disabled by chapter policy." },
      { status: 403, headers: NO_STORE },
    );
  }

  const { slug } = await ctx.params;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const res = await updateDashboardDigestSettings(slug, auth.user, {
    ...(typeof body.digestEnabled === "boolean" ? { digestEnabled: body.digestEnabled } : {}),
    ...(typeof body.digestDayOfWeek === "number" ? { digestDayOfWeek: body.digestDayOfWeek } : {}),
    ...(typeof body.digestHourUtc === "number" ? { digestHourUtc: body.digestHourUtc } : {}),
    ...(typeof body.discordWebhookUrl === "string" ? { discordWebhookUrl: body.discordWebhookUrl } : {}),
    ...(body.clearWebhook === true ? { clearWebhook: true } : {}),
  });

  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.status, headers: NO_STORE });
  }
  return NextResponse.json(
    {
      digestEnabled: res.digestEnabled,
      digestDayOfWeek: res.digestDayOfWeek,
      digestHourUtc: res.digestHourUtc,
      maskedWebhookUrl: res.maskedWebhookUrl,
    },
    { headers: NO_STORE },
  );
}
