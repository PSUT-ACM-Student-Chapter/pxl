"use client";

import { Button } from "@/components/ui";
import { OPEN_HOME_CUSTOMIZE_EVENT } from "./home-customize-events";

/** Calm header button that opens the unified "Customize home screen" dialog. */
export function CustomizeHomeButton() {
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      aria-haspopup="dialog"
      className="whitespace-normal text-left sm:whitespace-nowrap"
      onClick={() => window.dispatchEvent(new Event(OPEN_HOME_CUSTOMIZE_EVENT))}
    >
      <span aria-hidden>⚙</span> Customize home screen
    </Button>
  );
}
