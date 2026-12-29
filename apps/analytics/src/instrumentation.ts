import type { Instrumentation } from "next";
import { createErrorAlertReporter } from "@pxl/server/discord-webhook";

const reportError = createErrorAlertReporter({ service: "analytics" });

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") return;
  const error = err instanceof Error ? err : { message: String(err), digest: (err as { digest?: string })?.digest };
  await reportError(error, request, context);
};
