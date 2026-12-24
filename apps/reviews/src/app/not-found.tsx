import { ButtonLink } from "@pxl/ui";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";

export default function NotFound() {
  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <Pxl mood="wow" size={140} />
      <Window title="ERR_404" className="max-w-md">
        <p className="font-term text-2xl">&gt; code not found. check it and try again.</p>
        <ButtonLink href="/" variant="secondary" size="sm" className="mt-5">
          ◀ Back
        </ButtonLink>
      </Window>
    </div>
  );
}
