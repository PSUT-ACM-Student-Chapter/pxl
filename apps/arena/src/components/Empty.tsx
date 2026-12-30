import { ButtonLink, type ButtonVariant } from "@/components/ui";
import { EmptyStateCat } from "./CatCompanions";
import { Pxl } from "@pxl/ui/pxl";

/**
 * "Nothing here yet", said by PXL, with one clear primary CTA so an empty
 * section always gives the student a direct next step.
 */
export function Empty({
  children,
  action,
  actionNode,
  mood = "idle",
}: {
  children: React.ReactNode;
  action?: { href: string; label: string; variant?: ButtonVariant };
  actionNode?: React.ReactNode;
  mood?: "idle" | "happy" | "sleep";
}) {
  return (
    <div className="flex flex-wrap items-center gap-4 py-3">
      <div className="flex items-end gap-1.5">
        <Pxl size={52} mood={mood} />
        <EmptyStateCat mood={mood} />
      </div>
      <div className="min-w-0 flex-1 space-y-2.5">
        <p className="font-term text-xl leading-snug text-ink/80">&gt; {children}</p>
        {(action || actionNode) && (
          <div className="flex flex-wrap items-center gap-2">
            {action && (
              <ButtonLink href={action.href} variant={action.variant ?? "primary"} size="sm">
                {action.label} <span aria-hidden>→</span>
              </ButtonLink>
            )}
            {actionNode}
          </div>
        )}
      </div>
    </div>
  );
}
