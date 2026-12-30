import { Pxl } from "@pxl/ui/pxl";
import { CollabRoom } from "@/app/CollabRoom";

export default async function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CollabRoom roomId={id} logo={<Pxl size={22} animate={false} />} />;
}
