import { deleteReview, moderateComment } from "@/app/admin/actions";
import { reportComment } from "@/app/lecture-actions";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { SubmitButton } from "@/components/SubmitButton";
import { UndoForm } from "@/components/UndoToast";
import type { Portal } from "@/lib/access";

export type CommentView = {
  id: string;
  liked: string | null;
  improve: string | null;
  overall: number;
  status: "visible" | "held" | "hidden";
  flag: "filter" | "report" | null;
};

const small = "btn btn-ghost !px-2 !py-1 !text-[8px] !shadow-none";

function Decide({
  id,
  prevStatus,
  status,
  label,
  undoMessage,
  danger = false,
}: {
  id: string;
  prevStatus: "visible" | "held" | "hidden";
  status: "visible" | "hidden";
  label: string;
  undoMessage: string;
  danger?: boolean;
}) {
  return (
    <UndoForm
      action={moderateComment}
      undoAction={moderateComment}
      undoFields={{ id, status: prevStatus }}
      undoMessage={undoMessage}
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <SubmitButton className={`${small} ${danger ? "!bg-signal !text-white" : ""}`} pendingText="…">
        {label}
      </SubmitButton>
    </UndoForm>
  );
}

export function CommentCard({ c, portal, showLecture }: { c: CommentView; portal: Portal; showLecture?: React.ReactNode }) {
  const tag =
    c.status === "held"
      ? c.flag === "report"
        ? "⚑ REPORTED BY TRAINER"
        : "⚠ HELD BY FILTER"
      : c.status === "hidden"
        ? "HIDDEN FROM TRAINER"
        : null;

  return (
    <div
      className={`border-2 p-3 text-sm shadow-pixel-sm ${
        c.status === "held" ? "border-signal bg-signal/5" : c.status === "hidden" ? "border-ink bg-ink/10 text-ink/60" : "border-ink bg-white"
      }`}
    >
      <div className="mb-1 flex flex-wrap items-center gap-2 font-pixel text-[9px] text-ink/60">
        OVERALL {c.overall}/5
        {tag && <span className="text-signal">· {tag}</span>}
        {showLecture}
        <span className="ml-auto flex gap-2">
          {portal === "admin" && c.status === "held" && (
            <>
              <Decide id={c.id} prevStatus="held" status="visible" label="✓ APPROVE" undoMessage="Comment approved." />
              <Decide id={c.id} prevStatus="held" status="hidden" label="✕ KEEP HIDDEN" undoMessage="Comment kept hidden from trainer." danger />
            </>
          )}
          {portal === "admin" && c.status === "visible" && (
            <Decide id={c.id} prevStatus="visible" status="hidden" label="HIDE" undoMessage="Comment hidden from trainer." />
          )}
          {portal === "admin" && c.status === "hidden" && (
            <Decide id={c.id} prevStatus="hidden" status="visible" label="UNHIDE" undoMessage="Comment restored to trainer view." />
          )}
          {portal === "admin" && (
            <form action={deleteReview}>
              <input type="hidden" name="id" value={c.id} />
              <ConfirmSubmit
                className={`${small} !bg-signal !text-white`}
                label="🗑 DELETE"
                title="DELETE.EXE"
                message="Delete this whole review? Its comment AND its star ratings are removed for good, and the lecture's averages update. This can't be undone. (To just keep the comment from the trainer, use HIDE instead.)"
                confirmLabel="DELETE REVIEW"
              />
            </form>
          )}
          {portal === "trainer" && (
            <form action={reportComment}>
              <input type="hidden" name="id" value={c.id} />
              <ConfirmSubmit
                className={small}
                label="⚑ REPORT"
                title="REPORT.EXE"
                message="Report this comment as offensive? It disappears from your view right away and the committee will review it. The rating still counts."
                confirmLabel="REPORT"
              />
            </form>
          )}
        </span>
      </div>
      {c.liked && (
        <p className="break-words">
          <span className="font-semibold text-acm-dark">+ </span>
          {c.liked}
        </p>
      )}
      {c.improve && (
        <p className="break-words">
          <span className="font-semibold text-signal">△ </span>
          {c.improve}
        </p>
      )}
    </div>
  );
}
