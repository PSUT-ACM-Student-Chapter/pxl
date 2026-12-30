"use client";

import {
  dismissUndoToast,
  showUndoToast,
  UndoForm,
  UndoToastHost as SharedUndoToastHost,
  type UndoToastInput,
} from "@pxl/ui/UndoToast";
import { restoreArenaTrashAction } from "@/app/trash/actions";
import type { ArenaTrashKind } from "@/lib/arena-trash";

export { dismissUndoToast, showUndoToast, UndoForm, type UndoToastInput };

/** Mounted once in Arena's root layout to render floating Undo toasts. */
export function UndoToastHost() {
  return (
    <SharedUndoToastHost<ArenaTrashKind>
      cookieName="pxl_arena_undo"
      onRestore={restoreArenaTrashAction}
      trashHref="/trash"
      positionClassName="fixed right-4 bottom-20 z-50 sm:bottom-5 print:hidden"
    />
  );
}
