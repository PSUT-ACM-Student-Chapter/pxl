import Link from "next/link";
import { redirect } from "next/navigation";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { adminCount, currentAdmin } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { arenaSsoUrl, isSsoEnabled } from "@/lib/sso";
import { LoginForm, SetupForm } from "./LoginForm";

export const dynamic = "force-dynamic";

const SSO_ERROR: Record<string, string> = {
  invalid: "The Arena sign-in link expired or was invalid. Please try again.",
  inactive: "Your Reviews admin account is currently inactive.",
  not_authorized: "Your Arena account is not listed as a Reviews committee admin yet.",
  test_account: "Ephemeral Arena test accounts cannot sign in to Reviews.",
  disabled: "Arena single sign-on is not enabled on this environment yet.",
};

export default async function LoginPage({ searchParams }: PageProps<"/admin/login">) {
  if (await currentAdmin()) redirect("/admin");
  const [firstRun, sp, origin] = await Promise.all([adminCount().then((n) => n === 0), searchParams, baseUrl()]);
  const ssoErr = typeof sp.sso === "string" ? SSO_ERROR[sp.sso] : null;
  const ssoEnabled = isSsoEnabled();

  return (
    <div className="flex flex-col items-center gap-6">
      <Pxl mood="think" size={110} />
      {ssoErr && (
        <div role="alert" className="w-full max-w-md border-2 border-ink bg-signal px-3 py-2 text-sm text-white">
          {ssoErr}
        </div>
      )}
      {!firstRun && ssoEnabled && (
        <Window title="UNIFIED_LOGIN.EXE" className="w-full max-w-md">
          <p className="mb-3 text-sm">Sign in with your PXL Arena committee account—no separate Reviews password needed.</p>
          <a href={arenaSsoUrl("admin", origin)} className="btn w-full justify-center">
            ▶ SIGN IN WITH PXL ARENA
          </a>
        </Window>
      )}
      {firstRun ? <SetupForm /> : <LoginForm />}
      <Link href="/trainer/login" className="font-term text-lg text-acm-dark hover:underline">trainer? log in here ▶</Link>
    </div>
  );
}
