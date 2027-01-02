"use client";

import { useState } from "react";
import { Button } from "@/components/ui";
import { FRAME_LABELS, FRAMES, type Frame } from "@/lib/coach-stats";

/**
 * Clean time-frame bar for the Progress tab:
 * - Only reveals custom From/To date pickers when "custom dates" is selected.
 * - Only reveals a Block picker when "this block" is selected and multiple blocks exist.
 */
export function ProgressFrameBar({
  initialFrame,
  initialFrom,
  initialTo,
  initialBlockId,
  blocks,
}: {
  initialFrame: Frame;
  initialFrom?: string;
  initialTo?: string;
  initialBlockId?: string;
  blocks: { id: string; name: string }[];
}) {
  const [frame, setFrame] = useState<Frame>(initialFrame);

  return (
    <form method="get" className="mb-3 flex flex-wrap items-end gap-3">
      <input type="hidden" name="tab" value="progress" />
      <label className="block">
        <span className="label block">Time frame</span>
        <select
          name="frame"
          value={frame}
          onChange={(e) => setFrame(e.target.value as Frame)}
          className="field mt-1 w-auto text-sm"
        >
          {FRAMES.map((f) => (
            <option key={f} value={f}>
              {FRAME_LABELS[f]}
            </option>
          ))}
        </select>
      </label>

      {frame === "block" && blocks.length > 1 && (
        <label className="block">
          <span className="label block">Block</span>
          <select name="blockId" defaultValue={initialBlockId ?? blocks[0]?.id ?? ""} className="field mt-1 w-auto text-sm">
            {blocks.map((b) => (
              <option key={b.id} value={b.id} dir="auto">
                {b.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {frame === "custom" && (
        <>
          <label className="block">
            <span className="label block">From</span>
            <input type="date" name="from" defaultValue={initialFrom} className="field mt-1 w-auto text-sm" />
          </label>
          <label className="block">
            <span className="label block">To</span>
            <input type="date" name="to" defaultValue={initialTo} className="field mt-1 w-auto text-sm" />
          </label>
        </>
      )}

      <Button type="submit" variant="primary" size="sm">
        Show
      </Button>
    </form>
  );
}
