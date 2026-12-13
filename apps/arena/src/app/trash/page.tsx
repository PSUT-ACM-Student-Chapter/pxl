import Link from "next/link";
import { redirect } from "next/navigation";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Window } from "@/components/Window";
import { arenaTrashDaysLeft, type ArenaTrashCategory } from "@/lib/arena-trash";
import { listUserArenaTrash } from "@/lib/arena-trash-server";
import { currentUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import {
  purgeArenaTrashFormAction,
  purgeIdeCloudTrashItemAction,
  restoreArenaTrashFormAction,
} from "./actions";

const CATEGORIES: readonly { key: ArenaTrashCategory; label: string }[] = [
  { key: "all", label: "All" },
  { key: "todo", label: "To-do" },
  { key: "forms", label: "Forms" },
  { key: "training", label: "Training" },
  { key: "hiit", label: "HIIT" },
  { key: "coach", label: "Coach" },
  { key: "ide", label: "IDE Cloud" },
];

const BADGE_LABEL: Record<string, string> = {
  todo_block: "TO-DO DIR",
  todo_task: "TO-DO",
  form: "FORM",
  track_item: "TRAINING",
  track_template: "TEMPLATE",
  hiit_edition: "HIIT",
  hiit_day: "HIIT DAY",
  coach_goal: "GOAL",
  coach_topic: "TOPIC",
  coach_note: "NOTE",
  trainee_note: "NOTEBOOK",
  coach_chart: "CHART",
};

function parseCategory(raw: string | undefined): ArenaTrashCategory {
  if (raw && CATEGORIES.some((c) => c.key === raw)) return raw as ArenaTrashCategory;
  return "all";
}

export default async function UnifiedTrashPage({
  searchParams,
}: {
  searchParams: Promise<{ cat?: string }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/login");

  const [sp, { items, ideTrash }, nowMs] = await Promise.all([searchParams, listUserArenaTrash(user), serverNow()]);
  const cat = parseCategory(sp.cat);

  const totalCount = items.length + ideTrash.length;
  const counts: Record<ArenaTrashCategory, number> = {
    all: totalCount,
    todo: items.filter((i) => i.category === "todo").length,
    forms: items.filter((i) => i.category === "forms").length,
    training: items.filter((i) => i.category === "training").length,
    hiit: items.filter((i) => i.category === "hiit").length,
    coach: items.filter((i) => i.category === "coach").length,
    ide: ideTrash.length,
  };

  const visibleItems = cat === "all" ? items : cat === "ide" ? [] : items.filter((i) => i.category === cat);
  const showIde = cat === "all" || cat === "ide";

  return (
    <div className="space-y-6">
      <Window title={`TRASH.BIN — ${totalCount} ITEM${totalCount === 1 ? "" : "S"}`}>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink/75">
              Items you move to Trash stay recoverable for <strong>30 days</strong> (Forms: <strong>365 days</strong>)
              before automatic permanent deletion.
            </p>
            <Link href="/forms?tab=trash" className="font-mono text-xs text-acm hover:underline">
              Forms Trash →
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
            {CATEGORIES.map((c) => (
              <Link
                key={c.key}
                href={c.key === "all" ? "/trash" : `/trash?cat=${c.key}`}
                className={`border-2 border-line px-2.5 py-1 ${
                  cat === c.key ? "bg-navy font-semibold text-paper" : "bg-surface text-ink hover:bg-sky/40"
                }`}
              >
                {c.label} ({counts[c.key]})
              </Link>
            ))}
          </div>

          {visibleItems.length === 0 && (!showIde || ideTrash.length === 0) ? (
            <p className="py-8 text-center font-mono text-sm text-ink/65">
              {totalCount === 0 ? "Your Trash is empty." : "No trashed items in this category."}
            </p>
          ) : (
            <div className="space-y-5">
              {visibleItems.length > 0 && (
                <ul className="divide-y-2 divide-line/15 border-2 border-line bg-surface">
                  {visibleItems.map((item) => {
                    const daysLeft = arenaTrashDaysLeft(item.deletedAt, nowMs, item.retentionDays);
                    return (
                      <li key={`${item.kind}-${item.id}`} className="flex flex-wrap items-center gap-3 px-3.5 py-3">
                        <span className="border border-line bg-acm/15 px-1.5 py-0.5 font-pixel text-[8px] text-acm">
                          {BADGE_LABEL[item.kind] ?? item.kind.toUpperCase()}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-mono text-sm font-semibold">{item.title}</div>
                          <div className="truncate font-mono text-xs text-ink/65">
                            {item.subtitle} · {daysLeft} day{daysLeft === 1 ? "" : "s"} left
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <form action={restoreArenaTrashFormAction}>
                            <input type="hidden" name="kind" value={item.kind} />
                            <input type="hidden" name="id" value={item.id} />
                            <button type="submit" className="btn btn-ghost !px-2.5 !py-1 !text-[9px]">
                              ↺ RESTORE
                            </button>
                          </form>
                          <form action={purgeArenaTrashFormAction}>
                            <input type="hidden" name="kind" value={item.kind} />
                            <input type="hidden" name="id" value={item.id} />
                            <ConfirmButton
                              title="DELETE FOREVER?"
                              message={`Permanently delete "${item.title}"? This cannot be undone.`}
                              confirmLabel="DELETE FOREVER"
                              className="chip chip-danger"
                            >
                              ✕ DELETE
                            </ConfirmButton>
                          </form>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {showIde && ideTrash.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h2 className="font-pixel text-[9px] tracking-widest text-ink/75">
                      IDE CLOUD TRASH ({ideTrash.length})
                    </h2>
                    <a
                      href={process.env.NEXT_PUBLIC_IDE_URL?.trim() || "https://ide.psutacm.com"}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-xs text-acm hover:underline"
                    >
                      Open PXL IDE to restore →
                    </a>
                  </div>
                  <ul className="divide-y-2 divide-line/15 border-2 border-line bg-surface">
                    {ideTrash.map((item) => {
                      const daysLeft = arenaTrashDaysLeft(new Date(item.deletedAt), nowMs);
                      const label =
                        item.kind === "file"
                          ? item.name
                          : item.kind === "folder"
                            ? item.path
                            : item.kind === "template"
                              ? item.name
                              : item.title;
                      const badge =
                        item.kind === "file"
                          ? `IDE·${item.language.toUpperCase()}`
                          : item.kind === "folder"
                            ? "IDE·DIR"
                            : item.kind === "template"
                              ? "IDE·TPL"
                              : "IDE·LIVE";
                      return (
                        <li key={`ide-${item.id}`} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5">
                          <span className="border border-line bg-acm/15 px-1.5 py-0.5 font-pixel text-[8px] text-acm">
                            {badge}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-mono text-sm font-semibold">{label}</div>
                            <div className="font-mono text-xs text-ink/65">
                              Synced from PXL IDE · {daysLeft} day{daysLeft === 1 ? "" : "s"} left
                            </div>
                          </div>
                          <form action={purgeIdeCloudTrashItemAction}>
                            <input type="hidden" name="id" value={item.id} />
                            <ConfirmButton
                              title="REMOVE FROM IDE TRASH?"
                              message={`Permanently remove "${label}" from your synced IDE Cloud Trash?`}
                              confirmLabel="REMOVE"
                              className="chip chip-danger"
                            >
                              ✕ REMOVE
                            </ConfirmButton>
                          </form>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </Window>
    </div>
  );
}
