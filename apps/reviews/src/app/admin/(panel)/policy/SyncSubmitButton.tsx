"use client";

import { useFormStatus } from "react-dom";
import { Button } from "@pxl/ui";

export function SyncSubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="secondary" size="sm" disabled={pending}>
      {pending ? "Syncing…" : "Sync now"}
    </Button>
  );
}
