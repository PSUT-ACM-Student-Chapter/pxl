import Link from "next/link";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { Window } from "@/components/Window";
import { requireAdmin } from "@/lib/auth";
import { currentAdminPolicy } from "@/lib/policy";
import { REVIEWS_TRASH_RETENTION_DAYS, isReviewsTrashKind, reviewsTrashDaysLeft } from "@/lib/trash";
import { listAdminTrash } from "@/lib/trash-server";
import {
  emptyReviewsTrashAction,
  purgeReviewsTrashFormAction,
  restoreReviewsTrashFormAction,
} from "../../trash-actions";

const KIND_BADGE: Record<string, string> = {
  lecture: "LECTURE",
  review: "REVIEW",
  trainer: "TRAINER",
  role: "ROLE",
};

export default async function AdminTrashPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string }>;
}) {
  await requireAdmin();
  const [policy, sp] = await Promise.all([currentAdminPolicy(), searchParams]);
  const includeRoles = policy.can("policy.manage");
  const items = await listAdminTrash({ includeRoles });
  const filter = isReviewsTrashKind(sp.kind) ? sp.kind : "all";
  const visible = filter === "all" ? items : items.filter((item) => item.kind === filter);
  const nowMs = new Date().getTime();

  const counts = {
    all: items.length,
    lecture: items.filter((i) => i.kind === "lecture").length,
    review: items.filter((i) => i.kind === "review").length,
    trainer: items.filter((i) => i.kind === "trainer").length,
    role: items.filter((i) => i.kind === "role").length,
  };

  return (
    <Window title={`TRASH.BIN — ${items.length} ITEM${items.length === 1 ? "" : "S"}`}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink/75">
            Deleted lectures, reviews, trainers, and custom roles stay here for{" "}
            <strong>{REVIEWS_TRASH_RETENTION_DAYS} days</strong> before automatic permanent removal.
          </p>
          {items.length > 0 && (
            <form action={emptyReviewsTrashAction}>
              <ConfirmSubmit
                label="🗑 EMPTY TRASH"
                title="EMPTY TRASH?"
                message={`Permanently delete all ${items.length} item${items.length === 1 ? "" : "s"} in Trash? This cannot be undone.`}
                confirmLabel="EMPTY TRASH"
                className="btn btn-danger !px-3 !py-1.5 !text-[10px]"
              />
            </form>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          {(
            [
              ["all", `All (${counts.all})`],
              ["lecture", `Lectures (${counts.lecture})`],
              ["review", `Reviews (${counts.review})`],
              ["trainer", `Trainers (${counts.trainer})`],
              ...(includeRoles ? ([["role", `Roles (${counts.role})`]] as const) : []),
            ] as const
          ).map(([k, label]) => (
            <Link
              key={k}
              href={k === "all" ? "/admin/trash" : `/admin/trash?kind=${k}`}
              className={`border-2 border-ink px-2.5 py-1 ${
                filter === k ? "bg-navy font-semibold text-paper" : "bg-surface text-ink hover:bg-sky/40"
              }`}
            >
              {label}
            </Link>
          ))}
        </div>

        {visible.length === 0 ? (
          <p className="py-8 text-center font-mono text-sm text-ink/65">
            {items.length === 0 ? "Trash is empty." : "No trashed items in this category."}
          </p>
        ) : (
          <ul className="divide-y-2 divide-ink/15 border-2 border-ink bg-surface">
            {visible.map((item) => {
              const daysLeft = reviewsTrashDaysLeft(item.deletedAt, nowMs);
              return (
                <li key={`${item.kind}-${item.id}`} className="flex flex-wrap items-center gap-3 px-3.5 py-3">
                  <span className="border border-ink bg-acm/15 px-1.5 py-0.5 font-pixel text-[8px] text-acm">
                    {KIND_BADGE[item.kind]}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-sm font-semibold">{item.title}</div>
                    <div className="truncate font-mono text-xs text-ink/65">
                      {item.subtitle} · {daysLeft} day{daysLeft === 1 ? "" : "s"} left
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <form action={restoreReviewsTrashFormAction}>
                      <input type="hidden" name="kind" value={item.kind} />
                      <input type="hidden" name="id" value={item.id} />
                      <button type="submit" className="btn btn-ghost !px-2.5 !py-1 !text-[9px]">
                        ↺ RESTORE
                      </button>
                    </form>
                    <form action={purgeReviewsTrashFormAction}>
                      <input type="hidden" name="kind" value={item.kind} />
                      <input type="hidden" name="id" value={item.id} />
                      <ConfirmSubmit
                        label="✕ DELETE FOREVER"
                        title="DELETE FOREVER?"
                        message={`Permanently delete "${item.title}"? This cannot be undone.`}
                        confirmLabel="DELETE FOREVER"
                        className="btn btn-danger !px-2.5 !py-1 !text-[9px]"
                      />
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Window>
  );
}
