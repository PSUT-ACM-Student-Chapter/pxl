import { NextResponse } from "next/server";
import { escapeHtml, verifyUnsubscribeToken } from "@/lib/email";
import { unsubscribeEmailCategory } from "@/lib/notify";
import { NOTIFICATION_CATEGORIES } from "@/lib/notify-rules";
import { trackServer } from "@/lib/posthog-server";

function htmlPage(title: string, bodyHtml: string, status = 200) {
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>${escapeHtml(title)} · PXL Arena</title></head>
<body style="margin:0;padding:40px 16px;background:#f4efe6;color:#1b1b26;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">
  <main style="max-width:520px;margin:0 auto;background:#fffdf8;border:3px solid #1b1b26;padding:24px;">
    <h1 style="margin:0 0 12px;font-size:18px;color:#1b2447;">${escapeHtml(title)}</h1>
    ${bodyHtml}
  </main>
</body>
</html>`;
  return new NextResponse(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/**
 * GET never mutates state so email link scanners (e.g. Microsoft Safe Links / Gmail prefetchers)
 * cannot silently unsubscribe users. Renders a confirmation form that POSTs to this route.
 */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  const verified = verifyUnsubscribeToken(token);
  if (!verified) {
    return htmlPage(
      "Invalid unsubscribe link",
      `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;">This unsubscribe link is invalid or corrupted. You can change your notification settings on PXL Arena.</p>
       <a href="/me#notifications" style="display:inline-block;background:#1b2447;color:#fffdf8;text-decoration:none;padding:10px 16px;border:2px solid #1b1b26;font-weight:700;font-size:13px;">MANAGE NOTIFICATION SETTINGS ▶</a>`,
      400,
    );
  }
  const label = NOTIFICATION_CATEGORIES[verified.category].label;
  const action = `/api/notifications/unsubscribe?token=${encodeURIComponent(token)}&confirm=1`;
  return htmlPage(
    "Confirm unsubscribe",
    `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;">Turn off <strong>${escapeHtml(label)}</strong> email notifications on PXL Arena?</p>
     <form method="post" action="${escapeHtml(action)}" style="margin:0 0 16px;">
       <button type="submit" style="cursor:pointer;background:#1b2447;color:#fffdf8;padding:10px 16px;border:2px solid #1b1b26;font-weight:700;font-size:13px;font-family:inherit;">YES, UNSUBSCRIBE FROM ${escapeHtml(label.toUpperCase())}</button>
     </form>
     <a href="/me#notifications" style="font-size:13px;color:#1b2447;">Manage all notification settings instead</a>`,
  );
}

/** Handles both RFC 8058 one-click email unsubscribes (JSON) and browser confirmation form POSTs (HTML). */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  const isBrowserForm = url.searchParams.get("confirm") === "1";
  const verified = verifyUnsubscribeToken(token);
  if (!verified) {
    if (isBrowserForm) {
      return htmlPage(
        "Invalid unsubscribe link",
        `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;">This unsubscribe link is invalid or expired.</p>
         <a href="/me#notifications" style="display:inline-block;background:#1b2447;color:#fffdf8;text-decoration:none;padding:10px 16px;border:2px solid #1b1b26;font-weight:700;font-size:13px;">MANAGE NOTIFICATION SETTINGS ▶</a>`,
        400,
      );
    }
    return NextResponse.json({ ok: false, error: "Invalid token" }, { status: 400 });
  }
  const ok = await unsubscribeEmailCategory(verified.userId, verified.category);
  if (ok) {
    trackServer(verified.userId, "notification_email_unsubscribed", {
      category: verified.category,
      method: isBrowserForm ? "browser_confirm" : "one_click",
    });
  }
  if (isBrowserForm) {
    if (!ok) {
      return htmlPage(
        "Account not found",
        `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;">We couldn't find that account. No further emails will be sent.</p>`,
        404,
      );
    }
    const label = NOTIFICATION_CATEGORIES[verified.category].label;
    return htmlPage(
      "Unsubscribed",
      `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;">Email notifications for <strong>${escapeHtml(label)}</strong> have been turned off. You can re-enable them or adjust other channels anytime in your settings.</p>
       <a href="/me#notifications" style="display:inline-block;background:#1b2447;color:#fffdf8;text-decoration:none;padding:10px 16px;border:2px solid #1b1b26;font-weight:700;font-size:13px;">MANAGE NOTIFICATION SETTINGS ▶</a>`,
    );
  }
  return NextResponse.json({ ok });
}
