import { CATS, type CatId, type CatOutfit, type CatPose } from "@/lib/cats";
import { CatSprite } from "@pxl/ui/pets";
import { Pxl } from "@pxl/ui/pxl";

/**
 * Paired PXL + existing Arena cat sprite (Luna, Whiskers, or Socks) with a
 * crisp retro speech bubble that adapts cleanly to light & dark themes.
 */
export function OnboardingCatGuide({
  cat,
  pose = "sit",
  outfit,
  pxlMood = "idle",
  message,
  tip,
}: {
  cat: CatId;
  pose?: CatPose;
  outfit?: CatOutfit;
  pxlMood?: "idle" | "happy" | "think" | "wow" | "sleep";
  message: string;
  tip?: string;
}) {
  const profile = CATS[cat];
  return (
    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end sm:gap-3">
      <div className="flex shrink-0 items-end gap-1">
        <Pxl mood={pxlMood} size={48} />
        <CatSprite cat={cat} pose={pose} outfit={outfit} size={56} />
      </div>
      <div className="relative min-w-0 flex-1 border-2 border-line bg-surface px-3.5 py-2.5 shadow-[3px_3px_0_var(--color-shadow)]">
        <p className="font-pixel text-[8px] uppercase text-acm">
          {profile.name} &amp; PXL
        </p>
        <p className="mt-1 text-sm font-medium leading-snug text-title">{message}</p>
        {tip && (
          <p className="mt-1.5 border-t border-line/15 pt-1.5 text-xs text-ink/75">
            <span className="font-semibold text-acm">💡 {profile.name}&apos;s tip:</span> {tip}
          </p>
        )}
      </div>
    </div>
  );
}
