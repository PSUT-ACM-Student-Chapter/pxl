"use client";

import type { RankLadderPresetId } from "@pxl/rating";
import {
  previewSourceRatingAction,
  publishSourceRatingAction,
  voidSourceRatingAction,
} from "@/app/admin/rating-actions";
import { ArenaRatingPublishPanel } from "@/components/ArenaRatingWidgets";
import { Window } from "@/components/Window";

export function SourceRatingPublishBox({
  sourceType,
  sourceId,
  revalidateHref,
  canPublish,
  isPublished,
  existingStatus,
  publishedAtIso,
  rankLadder,
  provisionalCount,
}: {
  sourceType: "icpc" | "tournament";
  sourceId: string;
  revalidateHref: string;
  canPublish: boolean;
  isPublished: boolean;
  existingStatus: "finalized" | "voided" | null;
  publishedAtIso: string | null;
  rankLadder: RankLadderPresetId;
  provisionalCount: number;
}) {
  return (
    <Window title="ARENA RATINGS">
      <ArenaRatingPublishPanel
        sourceType={sourceType}
        canPublish={canPublish}
        isPublished={isPublished}
        existingStatus={existingStatus}
        publishedAtIso={publishedAtIso}
        rankLadder={rankLadder}
        provisionalCount={provisionalCount}
        onPreview={() => previewSourceRatingAction(sourceType, sourceId)}
        onPublish={(announceDiscord) =>
          publishSourceRatingAction(sourceType, sourceId, revalidateHref, announceDiscord)
        }
        onVoid={() => voidSourceRatingAction(sourceType, sourceId, revalidateHref)}
      />
    </Window>
  );
}
