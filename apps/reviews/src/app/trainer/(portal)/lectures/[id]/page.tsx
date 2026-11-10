import { LectureDetail } from "@/components/portal/LectureDetail";
import { requireLectureScope } from "@/lib/access";

export default async function TrainerLecturePage({ params }: PageProps<"/trainer/lectures/[id]">) {
  const lecture = await requireLectureScope("trainer", (await params).id);
  return <LectureDetail lecture={lecture} portal="trainer" />;
}
