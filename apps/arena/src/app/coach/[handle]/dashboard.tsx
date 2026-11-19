import { BY_LABELS, type ChartBy, type ChartCount, COUNT_LABELS, FRAME_LABELS, type Frame } from "@/lib/coach-stats";
import { ConfirmSubmit } from "../../training/forms";
import { deleteChartAction, moveChartAction } from "../actions";
import { ChartForm } from "../forms";

// The pair's DASHBOARD (SPEC-coaching-v2.md, phase 8), and the small bar chart OVERVIEW uses too.

/** A small bar chart: one column per entry, labelled underneath. */
export function Bars({ items, label }: { items: { label: string; value: number; title: string }[]; label: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div role="img" aria-label={label} className="flex h-28 items-end gap-1">
      {items.map((i) => (
        <div key={i.label} title={i.title} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
          <span className="font-term text-sm">{i.value || ""}</span>
          <div className="w-full border-2 border-line bg-phosphor" style={{ height: `${(i.value / max) * 70}%` }} />
          <span className="truncate font-pixel text-[7px]">{i.label}</span>
        </div>
      ))}
    </div>
  );
}

export type SavedChart = { id: string; count: ChartCount; by: ChartBy; frame: Frame; span: string | null; rows: { label: string; value: number }[] };

/**
 * The pair's saved charts in order; `span` null means the frame doesn't apply
 * now (no active block). `edit` gives the current coach the add form and
 * UP/DOWN/DELETE.
 */
export function Dashboard({ pairId, list, edit }: { pairId: string; list: SavedChart[]; edit: boolean }) {
  return (
    <div className="space-y-4">
      {list.length === 0 && <p className="font-term text-xl text-ink/70">&gt; no charts yet{edit ? ": add the first one." : "."}</p>}
      {list.map((c, i) => {
        const title = `${COUNT_LABELS[c.count]} by ${BY_LABELS[c.by]}`;
        return (
          <section key={c.id} className="space-y-2 border-2 border-line bg-surface p-2">
            <h3 className="label">
              {title} · {FRAME_LABELS[c.frame]}
              {c.span && <span className="text-ink/70"> ({c.span})</span>}
            </h3>
            {!c.span ? (
              <p className="font-term text-lg text-ink/70">&gt; no active block right now.</p>
            ) : c.rows.length ? (
              <Bars label={title} items={c.rows.map((r) => ({ label: c.by === "week" ? r.label.slice(5) : r.label, value: r.value, title: `${r.label}: ${r.value}` }))} />
            ) : (
              <p className="font-term text-lg text-ink/70">&gt; nothing in this time frame.</p>
            )}
            {edit && (
              <div className="flex flex-wrap gap-2">
                {i > 0 && <MoveButton chart={c.id} by="-1" label="▲ UP" />}
                {i < list.length - 1 && <MoveButton chart={c.id} by="1" label="▼ DOWN" />}
                <form action={deleteChartAction}>
                  <input type="hidden" name="chart" value={c.id} />
                  <ConfirmSubmit message={`Delete the chart "${title}"?`}>DELETE</ConfirmSubmit>
                </form>
              </div>
            )}
          </section>
        );
      })}
      {edit && <ChartForm pair={pairId} />}
    </div>
  );
}

function MoveButton({ chart, by, label }: { chart: string; by: "-1" | "1"; label: string }) {
  return (
    <form action={moveChartAction}>
      <input type="hidden" name="chart" value={chart} />
      <input type="hidden" name="by" value={by} />
      <button className="chip">{label}</button>
    </form>
  );
}
