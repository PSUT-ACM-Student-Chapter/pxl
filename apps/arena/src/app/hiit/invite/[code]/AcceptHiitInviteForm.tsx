"use client";

import { startTransition, useActionState } from "react";
import { ButtonLink } from "@/components/ui";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { acceptHiitEditorInvite, type HiitState } from "../../actions";

export function AcceptHiitInviteForm({ code, editionSlug, roleLabel }: { code: string; editionSlug: string; roleLabel: string }) {
  const [state, action, pending] = useActionState<HiitState, FormData>(acceptHiitEditorInvite, undefined);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(() => action(form));
  };

  if (state?.ok) {
    return (
      <div className="space-y-3">
        <FormResult state={state} />
        <ButtonLink href={`/hiit/manage?edition=${encodeURIComponent(editionSlug)}`} variant="primary">
          OPEN HIIT WORKSPACE ▶
        </ButtonLink>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="code" value={code} />
      <SubmitButton pending={pending}>
        {pending ? "ACCEPTING…" : `ACCEPT & JOIN AS ${roleLabel.toUpperCase()} ▶`}
      </SubmitButton>
      <FormResult state={state} />
    </form>
  );
}
