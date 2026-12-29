"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { CreateTeamForm, JoinByCodeForm } from "./TeamForms";

/** Primary CTA button opening the Create Team dialog directly (used in header and empty states). */
export function CreateTeamButton({ label = "+ Form a team" }: { label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" size="sm" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Form a New Team"
        description="Create a competition team roster and get a shareable join code and PXL IDE rooms."
        size="md"
      >
        <CreateTeamForm />
      </Dialog>
    </>
  );
}

/** Secondary CTA button opening the Join-by-Code dialog directly (used in header and empty states). */
export function JoinTeamButton({ label = "Join with code" }: { label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Join with a Code"
        description="Enter the invite code shared by your team captain."
        size="sm"
      >
        <JoinByCodeForm />
      </Dialog>
    </>
  );
}

export function TeamModals() {
  return (
    <>
      <JoinTeamButton />
      <CreateTeamButton label="+ New team" />
    </>
  );
}
