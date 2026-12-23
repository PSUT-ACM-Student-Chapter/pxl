import { currentUser } from "@/lib/auth";
import { previewScopeReach } from "@/lib/notify";
import { isNotifyCategory, type NotifyChannel } from "@/lib/notify-rules";
import { policyForUser } from "@/lib/policy";

const VALID_CHANNELS = new Set<NotifyChannel>(["in_app", "discord", "email"]);
const ZERO_REACH = { total: 0, inApp: 0, discord: 0, emailBackup: 0 };

/** Live dry-run audience reach for the Admin Broadcast composer. */
export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  const policy = await policyForUser(user);
  if (!policy.can("notifications.broadcast")) {
    return Response.json({ error: "Forbidden" }, { status: 403, headers: { "cache-control": "no-store" } });
  }

  const { searchParams } = new URL(request.url);
  const scope = (searchParams.get("scope") ?? "all").trim().slice(0, 60) || "all";
  const category = searchParams.get("category") ?? "";
  if (!isNotifyCategory(category)) {
    return Response.json(ZERO_REACH, { headers: { "cache-control": "no-store" } });
  }

  const critical = searchParams.get("critical") === "1" || searchParams.get("critical") === "true";
  const forceEmail = searchParams.get("forceEmail") === "1" || searchParams.get("forceEmail") === "true";
  const channelsParam = searchParams.get("channels");
  const onlyChannels =
    channelsParam === null
      ? undefined
      : channelsParam
          .split(",")
          .map((c) => c.trim())
          .filter((c): c is NotifyChannel => VALID_CHANNELS.has(c as NotifyChannel));

  if (onlyChannels && onlyChannels.length === 0) {
    return Response.json(ZERO_REACH, { headers: { "cache-control": "no-store" } });
  }

  try {
    const reach = await previewScopeReach(scope, {
      category,
      critical,
      forceEmail,
      onlyChannels,
    });
    return Response.json(reach, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.error("broadcast-reach preview failed", err);
    return Response.json(
      { error: "Failed to calculate reach" },
      { status: 500, headers: { "cache-control": "no-store" } },
    );
  }
}
