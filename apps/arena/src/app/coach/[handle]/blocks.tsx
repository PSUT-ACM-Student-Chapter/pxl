import { fullDateFmt } from "@/components/format";
import { Meter } from "@/components/Meter";
import { UserText } from "@/components/UserText";
import { type BlockState, blockReport } from "@/lib/coach-stats";
import type { blocks } from "@/lib/coaching";
import { ammanMidnight } from "@/lib/scoring";
import { quoteText } from "@/lib/user-text";
import { ConfirmSubmit } from "../../training/forms";
import { deleteBlockAction, moveToBlockAction, moveToTopicAction } from "../actions";
import { BlockForm } from "../forms";

// Training blocks on the tracker (SPEC-coaching-v2.md, phase 1).

type Block = Awaited<ReturnType<typeof blocks>>[number];

const badge = "inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle";
export const BLOCK_BADGE: Record<BlockState, { label: string; className: string }> = {
  active: { label: "ACTIVE", className: "bg-phosphor" },
  upcoming: { label: "UPCOMING", className: "bg-surface" },
  past: { label: "PAST", className: "bg-beige" },
};

const days = (b: Block) => fullDateFmt.formatRange(ammanMidnight(b.startsOn), ammanMidnight(b.endsOn));
const signed = (n: number | null) => (n === null ? "–" : n > 0 ? `+${n}` : String(n));

/** A group heading in the problem set or goals: the block's name, dates and state, or "No block". */
export function BlockHeading({ block, state }: { block: Block | null; state: BlockState | null }) {
  if (!block || !state) return <h2 className="label">No block</h2>;
  return (
    <h2 className="label flex flex-wrap items-center gap-2">
      <UserText as="span" text={block.name} />
      <span className="font-normal text-ink/70">{days(block)}</span>
      <span className={`${badge} ${BLOCK_BADGE[state].className}`}>{BLOCK_BADGE[state].label}</span>
    </h2>
  );
}

/** The coach moves a problem or goal into another block (or out of any), or with `to="topic"` ties a problem to another plan item. */
export function MoveTo({ what, id, current, list, to = "block" }: { what: "assignment" | "goal"; id: string; current: string | null; list: { id: string; name: string }[]; to?: "block" | "topic" }) {
  if (!list.length) return null;
  return (
    <form action={to === "block" ? moveToBlockAction : moveToTopicAction} className="flex items-center gap-1">
      {to === "block" && <input type="hidden" name="what" value={what} />}
      <input type="hidden" name="id" value={id} />
      <select name={to} defaultValue={current ?? ""} aria-label={to === "block" ? "Block" : "Topic"} className="field w-auto py-1 text-xs">
        <option value="">{to === "block" ? "No block" : "No topic"}</option>
        {list.map((b) => (
          <option key={b.id} value={b.id} dir="auto">{b.name}</option>
        ))}
      </select>
      <button className="chip">MOVE</button>
    </form>
  );
}

/**
 * The pair's blocks with each one's report once it has started, and (for the
 * current coach) the forms to add, edit and delete them.
 */
export function BlockPlan({
  pairId,
  list,
  states,
  data,
  now,
  edit,
  traineeReach,
  discordInviteUrl,
}: {
  pairId: string;
  list: Block[];
  states: Map<string, BlockState>;
  data: Omit<Parameters<typeof blockReport>[2], "set"> & { set: { blockId: string | null; solvedAt: Date | null }[] };
  now: Date;
  edit: boolean;
  traineeReach?: { total: number; inApp: number; discord: number; emailBackup: number } | null;
  discordInviteUrl?: string | null;
}) {
  return (
    <div className="space-y-4">
      {list.length === 0 && <p className="font-term text-xl text-ink/70">&gt; no blocks yet{edit ? ": plan 2–4 weeks at a time." : "."}</p>}
      {list.map((b) => {
        const state = states.get(b.id)!;
        const r = state === "upcoming" ? null : blockReport(b, now, { ...data, set: data.set.filter((a) => a.blockId === b.id) });
        return (
          <div key={b.id} className="space-y-2 border-2 border-line bg-surface p-3">
            <BlockHeading block={b} state={state} />
            {r && (
              <div className="space-y-2 text-sm">
                {r.total > 0 && <Meter label="Block problems" value={r.done} max={r.total}>{r.done}/{r.total} done</Meter>}
                <p className="text-ink/80">
                  {r.final ? "During the block" : "So far"}: {r.during.solves} solve{r.during.solves === 1 ? "" : "s"}
                  {r.during.avg !== null && `, average ${r.during.avg}`}, rating {signed(r.during.ratingChange)}.
                  <br />
                  The same time before: {r.before.solves} solve{r.before.solves === 1 ? "" : "s"}
                  {r.before.avg !== null && `, average ${r.before.avg}`}, rating {signed(r.before.ratingChange)}.
                </p>
              </div>
            )}
            {edit && (
              <details>
                <summary className="cursor-pointer text-sm">Edit</summary>
                <div className="mt-2 space-y-2">
                  <BlockForm pair={pairId} block={b} traineeReach={traineeReach} discordInviteUrl={discordInviteUrl} />
                  {state === "upcoming" && (
                    <form action={deleteBlockAction}>
                      <input type="hidden" name="block" value={b.id} />
                      <ConfirmSubmit message={`Delete the block ${quoteText(b.name)}? Its problems and goals stay, in no block.`}>DELETE BLOCK</ConfirmSubmit>
                    </form>
                  )}
                </div>
              </details>
            )}
          </div>
        );
      })}
      {edit && <BlockForm pair={pairId} traineeReach={traineeReach} discordInviteUrl={discordInviteUrl} />}
    </div>
  );
}
