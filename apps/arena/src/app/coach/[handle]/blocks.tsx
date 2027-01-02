import { fullDateFmt } from "@/components/format";
import { Badge, type BadgeTone } from "@/components/ui";
import { UserText } from "@/components/UserText";
import type { BlockState } from "@/lib/coach-stats";
import type { blocks } from "@/lib/coaching";
import type { TopicStatus } from "@/lib/coach-topics";
import { ammanMidnight } from "@/lib/scoring";

// Training block badges and headings shared across coaching views.

type Block = Awaited<ReturnType<typeof blocks>>[number];

export const BLOCK_BADGE: Record<BlockState, { label: string; tone: BadgeTone }> = {
  active: { label: "Active", tone: "success" },
  upcoming: { label: "Upcoming", tone: "info" },
  past: { label: "Past", tone: "neutral" },
};
export const TOPIC_STATUS: Record<TopicStatus, { label: string; word: string; className: string }> = {
  todo: { label: "TO LEARN", word: "To learn", className: "bg-surface" },
  learning: { label: "LEARNING", word: "Learning", className: "bg-amber" },
  done: { label: "✓ GOT IT", word: "Got it", className: "bg-phosphor" },
};

const days = (b: Block) => fullDateFmt.formatRange(ammanMidnight(b.startsOn), ammanMidnight(b.endsOn));

/** A group heading in the plan or goals: the block's name, dates and state, or `noneLabel`. */
export function BlockHeading({ block, state, noneLabel = "General / Backlog" }: { block: Block | null; state: BlockState | null; noneLabel?: string }) {
  if (!block || !state) return <h2 className="font-mono text-xs font-bold uppercase tracking-wide text-ink/70">{noneLabel}</h2>;
  return (
    <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-title">
      <UserText as="span" text={block.name} />
      <span className="font-normal text-xs text-ink/65">{days(block)}</span>
      <Badge tone={BLOCK_BADGE[state].tone}>{BLOCK_BADGE[state].label}</Badge>
    </h2>
  );
}
