import Link from "next/link";
import { redirect } from "next/navigation";
import { Pxl } from "@/components/Pxl";
import { adminCount, currentAdmin } from "@/lib/auth";
import { LoginForm, SetupForm } from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await currentAdmin()) redirect("/admin");
  const firstRun = (await adminCount()) === 0;
  return (
    <div className="flex flex-col items-center gap-6">
      <Pxl mood="think" size={110} />
      {firstRun ? <SetupForm /> : <LoginForm />}
      <Link href="/trainer/login" className="font-term text-lg text-acm-dark hover:underline">trainer? log in here ▶</Link>
    </div>
  );
}
