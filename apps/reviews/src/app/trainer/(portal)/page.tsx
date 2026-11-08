import { TrainerDashboard } from "@/components/portal/TrainerDashboard";
import { requireTrainer } from "@/lib/auth";
import { semesterFor, trainerSemesters } from "@/lib/semesters";

export default async function TrainerHome({ searchParams }: PageProps<"/trainer">) {
  const me = await requireTrainer();
  const [semester, semesters] = await Promise.all([semesterFor((await searchParams).semester), trainerSemesters(me.id)]);
  return <TrainerDashboard trainer={me} portal="trainer" semester={semester} semesters={semesters} />;
}
