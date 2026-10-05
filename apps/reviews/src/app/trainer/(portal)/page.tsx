import { TrainerDashboard } from "@/components/portal/TrainerDashboard";
import { requireTrainer } from "@/lib/auth";

export default async function TrainerHome() {
  const me = await requireTrainer();
  return <TrainerDashboard trainer={me} portal="trainer" />;
}
