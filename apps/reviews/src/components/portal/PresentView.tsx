import { eq } from "drizzle-orm";
import Link from "next/link";
import QRCode from "qrcode";
import { db, trainers, type Lecture } from "@/db";
import { Pxl } from "@/components/Pxl";
import { portalBase, type Portal } from "@/lib/access";
import { baseUrl } from "@/lib/base-url";
import { acceptingReviews } from "@/lib/criteria";
import { currentLiveCode, ROTATE_SECONDS } from "@/lib/live-code";
import { LiveCode } from "./LiveCode";

const msUntil = (d: Date | null) => (d ? Math.max(0, d.getTime() - Date.now()) : null);

// Full-screen view for the projector at the end of a lecture.
// Call only after the caller's access to `lecture` has been checked.
export async function PresentView({ lecture, portal }: { lecture: Lecture; portal: Portal }) {
  const id = lecture.id;
  const open = acceptingReviews(lecture);
  const showCode = open && lecture.attendance != null;
  const [[{ name: trainer }], initialLive] = await Promise.all([
    db.select({ name: trainers.name }).from(trainers).where(eq(trainers.id, lecture.trainerId)),
    showCode
      ? (async () => {
          const { code, secondsLeft } = currentLiveCode(id);
          const url = `${await baseUrl()}/j/${code}`;
          const qr = await QRCode.toString(url, { type: "svg", margin: 1, color: { dark: "#13162b", light: "#f5f0e3" } });
          return { live: { code, secondsLeft, url, qr }, closesInMs: msUntil(lecture.closesAt) };
        })()
      : Promise.resolve(null),
  ]);

  return (
    <div className="fixed inset-0 z-50 overflow-auto bg-sky [background-image:radial-gradient(color-mix(in_srgb,var(--color-acm)_22%,transparent)_1.2px,transparent_1.3px)] [background-size:14px_14px]">
      <div className="flex min-h-full flex-col items-center justify-center gap-6 p-6 pt-16 text-center">
        <Link
          href={`${portalBase(portal)}/lectures/${id}`}
          className="btn btn-ghost fixed left-4 top-4 z-10 !px-3 !py-2 !text-[10px]"
        >
          ✕ EXIT
        </Link>
        <div className="flex items-end gap-4">
          <Pxl mood="happy" size={90} />
          <div className="text-left">
            <p className="font-term text-3xl text-acm-dark">
              &gt; rate today&apos;s lecture!
            </p>
            <h1 className="font-pixel text-xl leading-relaxed text-navy">
              {lecture.title}
            </h1>
            <p className="text-lg">
              with <strong>{trainer}</strong>
            </p>
          </div>
        </div>
        {open && lecture.attendance == null ? (
          <p className="crt px-6 py-3 text-3xl">ENTER THE ATTENDANCE ON THE LECTURE PAGE FIRST</p>
        ) : open ? (
          <>
            <LiveCode
              key={lecture.closesAt?.toISOString() ?? "open"}
              portal={portal}
              lectureId={id}
              big
              rotateSeconds={ROTATE_SECONDS}
              initial={initialLive?.live ?? null}
              closesInMs={initialLive?.closesInMs ?? null}
            />
            <p className="font-term text-2xl">
              scan the QR, or open the site and type the code · 100% anonymous
            </p>
          </>
        ) : (
          <p className="crt px-6 py-3 text-4xl">REVIEWS CLOSED</p>
        )}
      </div>
    </div>
  );
}
