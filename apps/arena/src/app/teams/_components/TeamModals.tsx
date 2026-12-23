"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { CreateTeamForm, JoinByCodeForm } from "./TeamForms";

export function TeamModals() {
  const [modal, setModal] = useState<"create" | "join" | null>(null);

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setModal("join")}>
        Join with code
      </Button>
      <Button variant="primary" size="sm" onClick={() => setModal("create")}>
        + New team
      </Button>

      <Dialog
        open={modal === "join"}
        onClose={() => setModal(null)}
        title="Join with a Code"
        description="Enter the invite code shared by your team captain."
        size="sm"
      >
        <JoinByCodeForm />
      </Dialog>

      <Dialog
        open={modal === "create"}
        onClose={() => setModal(null)}
        title="Form a New Team"
        description="Create a competition team roster and get a shareable join code and PXL IDE rooms."
        size="md"
      >
        <CreateTeamForm />
      </Dialog>
    </>
  );
}
