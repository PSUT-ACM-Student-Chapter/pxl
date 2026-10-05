import { LectureDetail } from "@/components/portal/LectureDetail";
import { requireLectureScope } from "@/lib/access";

export default async function AdminLecturePage({ params }: PageProps<"/admin/lectures/[id]">) {
  const lecture = await requireLectureScope("admin", (await params).id);
  return <LectureDetail lecture={lecture} portal="admin" />;
}
