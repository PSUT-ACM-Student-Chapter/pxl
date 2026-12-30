"use client";

import { useRef } from "react";
import { useFormStatus } from "react-dom";
import { Window } from "@pxl/ui/window";

/**
 * A destructive button that asks first. Place it inside the <form> it should
 * submit: the first click opens a dialog, and only "confirm" submits.
 */
export function ConfirmSubmit({
  label,
  title,
  message,
  confirmLabel = "YES, DO IT",
  className = "btn btn-danger",
}: {
  label: React.ReactNode;
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { pending } = useFormStatus();

  return (
    <>
      <button type="button" className={className} disabled={pending} onClick={() => dialog.current?.showModal()}>
        {pending ? "WORKING…" : label}
      </button>
      <dialog ref={dialog} className="m-auto w-[min(28rem,calc(100%-2rem))] bg-transparent p-0 backdrop:bg-navy/70">
        <Window title={title} bodyClassName="space-y-4 p-5 text-left">
          <div className="text-sm">{message}</div>
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" className="btn btn-ghost" onClick={() => dialog.current?.close()}>
              CANCEL
            </button>
            <button type="submit" className="btn btn-danger" onClick={() => dialog.current?.close()}>
              {confirmLabel}
            </button>
          </div>
        </Window>
      </dialog>
    </>
  );
}
