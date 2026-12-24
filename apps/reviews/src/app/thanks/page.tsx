import { ButtonLink } from "@pxl/ui";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";

export default function Thanks() {
  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <Pxl mood="happy" size={160} />
      <Window title="SUCCESS.LOG" className="max-w-md">
        <p className="font-pixel text-xs leading-relaxed text-navy">REVIEW SAVED!</p>
        <p className="mt-3">Thanks — your feedback helps our trainers level up. See you next session.</p>
        <ButtonLink href="/" variant="secondary" size="sm" className="mt-5">
          ◀ Home
        </ButtonLink>
      </Window>
    </div>
  );
}
