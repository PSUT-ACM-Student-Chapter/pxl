import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SSO_PAUSE_COOKIE } from "@pxl/auth/server";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { currentTrainer } from "@/lib/auth";
import { isArenaSsoV2Ready, isSsoEnabled } from "@/lib/sso";
import { TrainerLoginForm } from "./TrainerLoginForm";

export const dynamic = "force-dynamic";

const SSO_ERROR: Record<string, string> = {
  invalid: "The Arena sign-in link expired or was invalid. Please try again.",
  csrf: "Sign-in session check failed. Please click Sign in with PXL Arena again from this browser.",
  replayed: "That Arena sign-in link was already used. Please sign in again.",
  inactive: "Your trainer account is currently inactive.",
  not_authorized: "Your Arena email is not linked to a Reviews trainer profile yet. Ask a committee admin to set your email.",
  test_account: "Ephemeral Arena test accounts cannot sign in to Reviews.",
  disabled: "Arena single sign-on is not enabled on this environment yet.",
};

export default async function TrainerLoginPage({ searchParams }: PageProps<"/trainer/login">) {
  if (await currentTrainer()) redirect("/trainer");
  const ssoEnabled = isSsoEnabled();
  const [sp, jar, arenaSsoReady] = await Promise.all([
    searchParams,
    cookies(),
    ssoEnabled ? isArenaSsoV2Ready() : Promise.resolve(false),
  ]);
  const ssoParam = typeof sp.sso === "string" ? sp.sso : null;
  const ssoPaused = jar.get(SSO_PAUSE_COOKIE)?.value === "1";

  // Zero-click silent Arena SSO when visiting /trainer unauthenticated (skipped after logout, fallback, or deploy skew).
  if (arenaSsoReady && !ssoParam && !ssoPaused) {
    redirect("/api/sso/start?portal=trainer&prompt=none");
  }

  const ssoErr = ssoParam ? SSO_ERROR[ssoParam] : null;

  return (
    <div className="flex flex-col items-center gap-6">
      <Pxl mood="happy" size={110} />
      {ssoErr && (
        <div role="alert" className="w-full max-w-md border-2 border-ink bg-signal px-3 py-2 text-sm text-white">
          {ssoErr}
        </div>
      )}
      {arenaSsoReady && (
        <Window title="UNIFIED_LOGIN.EXE" className="w-full max-w-md">
          <p className="mb-3 text-sm">Sign in with your PXL Arena account if your trainer profile uses the same email.</p>
          <a href="/api/sso/start?portal=trainer" className="btn w-full justify-center">
            ▶ SIGN IN WITH PXL ARENA
          </a>
        </Window>
      )}
      <TrainerLoginForm />
      <Link href="/admin/login" className="font-term text-lg text-acm-dark hover:underline">committee admin? log in here ▶</Link>
    </div>
  );
}
