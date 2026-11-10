import Link from "next/link";
import { redirect } from "next/navigation";
import { Pxl } from "@/components/Pxl";
import { currentTrainer } from "@/lib/auth";
import { TrainerLoginForm } from "./TrainerLoginForm";

export default async function TrainerLoginPage() {
  if (await currentTrainer()) redirect("/trainer");
  return (
    <div className="flex flex-col items-center gap-6">
      <Pxl mood="happy" size={110} />
      <TrainerLoginForm />
      <Link href="/admin/login" className="font-term text-lg text-acm-dark hover:underline">committee admin? log in here ▶</Link>
    </div>
  );
}
