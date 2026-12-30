"use client";

import {
  dismissUndoToast,
  showUndoToast,
  UndoForm,
  UndoToastHost as SharedUndoToastHost,
  type UndoToastInput,
} from "@pxl/ui/UndoToast";
import { restoreReviewsTrashAction } from "@/app/admin/trash-actions";
import type { ReviewsTrashKind } from "@/lib/trash";

export { dismissUndoToast, showUndoToast, UndoForm, type UndoToastInput };

function reviewsTrashHref(pathname: string): string {
  return pathname.startsWith("/trainer") ? "/trainer" : "/admin/trash";
}

/** Mounted once in Reviews' root layout to render floating Undo toasts. */
export function UndoToastHost() {
  return (
    <SharedUndoToastHost<ReviewsTrashKind>
      cookieName="pxl_reviews_undo"
      onRestore={restoreReviewsTrashAction}
      trashHref={reviewsTrashHref}
      positionClassName="fixed right-4 bottom-5 z-50 print:hidden"
    />
  );
}
