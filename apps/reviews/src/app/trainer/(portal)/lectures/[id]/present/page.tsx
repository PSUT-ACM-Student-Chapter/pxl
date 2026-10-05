import { PresentView } from "@/components/portal/PresentView";
import { requireLectureScope } from "@/lib/access";

export default async function TrainerPresentPage({ params }: PageProps<"/trainer/lectures/[id]/present">) {
  const lecture = await requireLectureScope("trainer", (await params).id);
  return <PresentView lecture={lecture} portal="trainer" />;
}
