import { PresentView } from "@/components/portal/PresentView";
import { requireLectureScope } from "@/lib/access";

export default async function AdminPresentPage({ params }: PageProps<"/admin/lectures/[id]/present">) {
  const lecture = await requireLectureScope("admin", (await params).id);
  return <PresentView lecture={lecture} portal="admin" />;
}
