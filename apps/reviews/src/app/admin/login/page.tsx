import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SSO_PAUSE_COOKIE } from "@pxl/auth/server";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { adminCount, currentAdmin } from "@/lib/auth";
import { isArenaSsoV2Ready, isSsoEnabled } from "@/lib/sso";
import { LoginForm, SetupForm } from "./LoginForm";

export const dynamic = "force-dynamic";

const SSO_ERROR: Record<string, string> = {
  invalid: "The Arena sign-in link expired or was invalid. Please try again.",
  csrf: "Sign-in session check failed. Please click Sign in with PXL Arena again from this browser.",
  replayed: "That Arena sign-in link was already used. Please sign in again.",
  inactive: "Your Reviews admin account is currently inactive.",
  not_authorized: "Your Arena account is not listed as a Reviews committee admin yet.",
  test_account: "Ephemeral Arena test accounts cannot sign in to Reviews.",
  disabled: "Arena single sign-on is not enabled on this environment yet.",
};

export default async function LoginPage({ searchParams }: PageProps<"/admin/login">) {
  if (await currentAdmin()) redirect("/admin");
  const ssoEnabled = isSsoEnabled();
  const [firstRun, sp, jar, arenaSsoReady] = await Promise.all([
    adminCount().then((n) => n === 0),
    searchParams,
    cookies(),
    ssoEnabled ? isArenaSsoV2Ready() : Promise.resolve(false),
  ]);
  const ssoParam = typeof sp.sso === "string" ? sp.sso : null;
  const ssoPaused = jar.get(SSO_PAUSE_COOKIE)?.value === "1";

  // Zero-click silent Arena SSO when visiting /admin unauthenticated (skipped after logout, fallback, or deploy skew).
  if (!firstRun && arenaSsoReady && !ssoParam && !ssoPaused) {
    redirect("/api/sso/start?portal=admin&prompt=none");
  }

  const ssoErr = ssoParam ? SSO_ERROR[ssoParam] : null;

  return (
    <div className="flex flex-col items-center gap-6">
      <Pxl mood="think" size={110} />
      {ssoErr && (
        <div role="alert" className="w-full max-w-md border-2 border-ink bg-signal px-3 py-2 text-sm text-white">
          {ssoErr}
        </div>
      )}
      {!firstRun && arenaSsoReady && (
        <Window title="UNIFIED_LOGIN.EXE" className="w-full max-w-md">
          <p className="mb-3 text-sm">Sign in with your PXL Arena committee account—no separate Reviews password needed.</p>
          <a href="/api/sso/start?portal=admin" className="btn w-full justify-center">
            ▶ SIGN IN WITH PXL ARENA
          </a>
        </Window>
      )}
      {firstRun ? <SetupForm /> : <LoginForm />}
      <Link href="/trainer/login" className="font-term text-lg text-acm-dark hover:underline">trainer? log in here ▶</Link>
    </div>
  );
}
