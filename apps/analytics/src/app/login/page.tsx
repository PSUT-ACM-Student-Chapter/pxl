import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentAnalyticsUser } from "@/lib/auth";
import { arenaPublicUrl, isAnalyticsSsoConfigured } from "@/lib/sso";

export const metadata: Metadata = {
  title: "Staff Sign In",
};

const SSO_ERROR_MESSAGES: Record<string, { title: string; detail: string }> = {
  invalid: {
    title: "Sign-in link expired or invalid",
    detail: "Your Arena sign-in link expired or could not be verified. Please try signing in again.",
  },
  not_authorized: {
    title: "Staff access required",
    detail: "Your Arena account does not currently have Analytics access. Ask an admin to grant Analytics Viewer in Arena Policy Roles.",
  },
  test_account: {
    title: "Test accounts cannot sign in",
    detail: "Switch back to your personal staff account in PXL Arena before opening PXL Analytics.",
  },
  disabled: {
    title: "Analytics sign-in is not enabled yet",
    detail: "Single sign-on is still being configured for this deployment. Contact a chapter developer if this persists.",
  },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ sso?: string }>;
}) {
  const user = await currentAnalyticsUser();
  if (user) {
    redirect("/");
  }

  const params = await searchParams;
  const errorInfo = params.sso ? SSO_ERROR_MESSAGES[params.sso] : undefined;
  const configured = isAnalyticsSsoConfigured();
  const arenaUrl = arenaPublicUrl();

  return (
    <div className="mx-auto flex max-w-md flex-col justify-center py-10 sm:py-16">
      <section className="panel p-6 sm:p-8">
        <p className="kicker text-acm-dark">Staff Workspace</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-title">PXL Analytics</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink/80">
          Sign in with your PXL Arena staff account to view dashboards, experiment results, and aggregate chapter metrics.
        </p>

        {errorInfo && (
          <div
            role="alert"
            className="mt-5 border-2 border-signal bg-signal/10 p-3.5 text-sm"
          >
            <p className="font-semibold text-title">{errorInfo.title}</p>
            <p className="mt-1 text-xs leading-relaxed text-ink/85">{errorInfo.detail}</p>
          </div>
        )}

        <div className="mt-6 flex flex-col gap-3">
          {configured ? (
            <a href="/api/sso/start" className="btn w-full justify-center py-2.5 text-sm">
              Sign in with PXL Arena →
            </a>
          ) : (
            <div className="border-2 border-line bg-subtle p-3.5 text-xs text-ink/85">
              <p className="font-semibold text-title">Sign-in not configured</p>
              <p className="mt-1 leading-relaxed">
                Arena single sign-on has not been enabled on this server yet. Contact a chapter developer to finish setup.
              </p>
            </div>
          )}

          <a
            href={arenaUrl}
            className="btn btn-ghost w-full justify-center py-2 text-xs"
          >
            Back to PXL Arena
          </a>
        </div>

        <p className="mt-6 border-t border-line-soft pt-4 text-xs text-ink/70">
          Access is managed through staff roles in PXL Arena Admin. Student personal details and anonymous lecture reviews are never shown here.
        </p>
      </section>
    </div>
  );
}
