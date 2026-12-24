import type { Metadata } from "next";
import { ButtonLink } from "@pxl/ui";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";

export const metadata: Metadata = { title: "Privacy · PXL Reviews · ACM PSUT" };

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="happy" size={72} />
        <h1 className="font-pixel text-base leading-relaxed text-navy">Privacy &amp; anonymity</h1>
      </div>

      <Window title="PRIVACY.TXT" bodyClassName="space-y-4 p-5 text-sm leading-relaxed">
        <p>
          PXL Reviews is run by the PSUT ACM Student Chapter so students can give honest, anonymous feedback on
          problem-solving training lectures.
        </p>

        <h2 className="label">Students</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>We store your ratings, the difficulty you chose, your two written comments, and the <em>day</em> you submitted.</li>
          <li>
            We do <strong>not</strong> store your name, email, student ID, IP address, device details, or the time of day.
          </li>
          <li>
            A random code in a cookie stops the same browser reviewing a lecture twice. We only keep a scrambled
            version of it, which can&apos;t identify you or link your reviews across lectures.
          </li>
          <li>
            To prevent spam we briefly count requests per network using a scrambled key; these counters are deleted
            after 10–15 minutes.
          </li>
          <li>
            Whether you turned the seasonal effects or sounds on or off is saved in your own browser only. It&apos;s
            never sent to us.
          </li>
          <li>Trainers see averages and comments, never who wrote them. Don&apos;t put your name in a comment.</li>
          <li>
            Comments with offensive language are held for the committee to review before a trainer can see them.
            Ratings always count.
          </li>
        </ul>

        <h2 className="label">Trainers &amp; committee</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Trainer accounts store a name, email, and a securely hashed password.</li>
          <li>
            Trainers and the committee can download their reviews as a spreadsheet. It contains the same
            anonymous ratings and comments shown on the site, in shuffled order, with no student details.
          </li>
        </ul>

        <h2 className="label">Contact</h2>
        <p>
          Questions or removal requests: contact the PSUT ACM Student Chapter committee.
        </p>
      </Window>

      <ButtonLink href="/" variant="secondary" size="sm">
        ◀ Home
      </ButtonLink>
    </div>
  );
}
