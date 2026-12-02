import Link from "next/link";
import { redirect } from "next/navigation";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { currentTrainer } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { arenaSsoUrl, isSsoEnabled } from "@/lib/sso";
import { TrainerLoginForm } from "./TrainerLoginForm";

export const dynamic = "force-dynamic";

const SSO_ERROR: Record<string, string> = {
  invalid: "The Arena sign-in link expired or was invalid. Please try again.",
  inactive: "Your trainer account is currently inactive.",
  not_authorized: "Your Arena email is not linked to a Reviews trainer profile yet. Ask a committee admin to set your email.",
  test_account: "Ephemeral Arena test accounts cannot sign in to Reviews.",
  disabled: "Arena single sign-on is not enabled on this environment yet.",
};

export default async function TrainerLoginPage({ searchParams }: PageProps<"/trainer/login">) {
  if (await currentTrainer()) redirect("/trainer");
  const [sp, origin] = await Promise.all([searchParams, baseUrl()]);
  const ssoErr = typeof sp.sso === "string" ? SSO_ERROR[sp.sso] : null;
  const ssoEnabled = isSsoEnabled();

  return (
    <div className="flex flex-col items-center gap-6">
      <Pxl mood="happy" size={110} />
      {ssoErr && (
        <div role="alert" className="w-full max-w-md border-2 border-ink bg-signal px-3 py-2 text-sm text-white">
          {ssoErr}
        </div>
      )}
      {ssoEnabled && (
        <Window title="UNIFIED_LOGIN.EXE" className="w-full max-w-md">
          <p className="mb-3 text-sm">Sign in with your PXL Arena account if your trainer profile uses the same email.</p>
          <a href={arenaSsoUrl("trainer", origin)} className="btn w-full justify-center">
            ▶ SIGN IN WITH PXL ARENA
          </a>
        </Window>
      )}
      <TrainerLoginForm />
      <Link href="/admin/login" className="font-term text-lg text-acm-dark hover:underline">committee admin? log in here ▶</Link>
    </div>
  );
}
