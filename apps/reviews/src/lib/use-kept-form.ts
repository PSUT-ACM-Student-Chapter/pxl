"use client";

import { startTransition, useActionState } from "react";

/**
 * Like useActionState, but the form keeps what the user typed when the server
 * answers with an error. (React resets uncontrolled fields after a `<form
 * action>` submit, which wiped a student's ratings on "session expired".)
 * Use: const [state, onSubmit, pending] = useKeptForm(serverAction, {});
 *      <form onSubmit={onSubmit}>
 */
export function useKeptForm<S>(action: (prev: Awaited<S>, formData: FormData) => S | Promise<S>, initial: Awaited<S>) {
  const [state, dispatch, pending] = useActionState(action, initial);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    startTransition(() => dispatch(formData));
  };
  return [state, onSubmit, pending] as const;
}
