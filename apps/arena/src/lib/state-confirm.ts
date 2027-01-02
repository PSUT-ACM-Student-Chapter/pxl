/**
 * Pure confirmation copy builders for state-changing actions across Arena
 * (ICPC mode, HIIT, Training, Forms, Admin policy/experiments/wrapped, etc.).
 * Kept DB-free and framework-free so every surface shares consistent wording
 * and every transition is directly unit-tested.
 */

export type StateConfirmCopy = {
  title: string;
  message: string;
  confirmLabel: string;
  danger: boolean;
};

export type IcpcJudgingModeChoice = "auto" | "auto_manual" | "manual";

const JUDGING_MODE_LABEL: Record<IcpcJudgingModeChoice, string> = {
  auto: "Autojudge (Auto)",
  auto_manual: "Hybrid Review (Autotest + Manual Verdict)",
  manual: "Manual Only",
};

export function confirmIcpcJudgingMode(opts: {
  next: IcpcJudgingModeChoice;
  scope: "all" | "problem";
  problemLetter?: string;
  problemTitle?: string;
  contestStatus?: string;
}): StateConfirmCopy {
  const targetLabel = JUDGING_MODE_LABEL[opts.next];
  const subject =
    opts.scope === "all"
      ? "all problems in this contest"
      : `Problem ${opts.problemLetter ?? ""}${opts.problemTitle ? ` (${opts.problemTitle})` : ""}`;

  const liveNote =
    opts.contestStatus === "running"
      ? " This contest is currently LIVE and takes effect immediately."
      : "";

  if (opts.next === "auto") {
    return {
      title: opts.scope === "all" ? "SWITCH ALL PROBLEMS TO AUTO?" : `SWITCH PROBLEM ${opts.problemLetter ?? ""} TO AUTO?`,
      message:
        `Switch ${subject} to ${targetLabel}? Ready auto-verdicts will be published immediately to contestants and the scoreboard, and unjudged submissions will be queued for automatic grading.${liveNote}`,
      confirmLabel: opts.scope === "all" ? "SET ALL AUTO" : "SWITCH TO AUTO",
      danger: false,
    };
  }

  if (opts.next === "auto_manual") {
    return {
      title: opts.scope === "all" ? "SWITCH ALL PROBLEMS TO HYBRID?" : `SWITCH PROBLEM ${opts.problemLetter ?? ""} TO HYBRID?`,
      message:
        `Switch ${subject} to ${targetLabel}? Autotests will still run, but final verdicts will be held for judge approval before appearing to teams.${liveNote}`,
      confirmLabel: opts.scope === "all" ? "SET ALL HYBRID" : "SWITCH TO HYBRID",
      danger: true,
    };
  }

  return {
    title: opts.scope === "all" ? "SWITCH ALL PROBLEMS TO MANUAL?" : `SWITCH PROBLEM ${opts.problemLetter ?? ""} TO MANUAL?`,
    message:
      `Switch ${subject} to ${targetLabel}? Submissions will not run autotests and will wait for judges to grade them manually.${liveNote}`,
    confirmLabel: opts.scope === "all" ? "SET ALL MANUAL" : "SWITCH TO MANUAL",
    danger: true,
  };
}

export function confirmIcpcIdePolicy(next: "strict_ide" | "open_ide", contestStatus?: string): StateConfirmCopy {
  const liveNote = contestStatus === "running" ? " This takes effect immediately for all active teams." : "";
  if (next === "strict_ide") {
    return {
      title: "SWITCH TO STRICT IDE?",
      message: `Lock this contest to Strict PXL IDE Only? Teams will be restricted to the contest cockpit and PXL IDE, and local file uploads will be blocked.${liveNote}`,
      confirmLabel: "ENABLE STRICT IDE",
      danger: true,
    };
  }
  return {
    title: "SWITCH TO OPEN IDE?",
    message: `Switch this contest to Open IDE? Teams will be able to submit from PXL IDE or upload solutions from local editors, and IDE lockdown will be lifted.${liveNote}`,
    confirmLabel: "ENABLE OPEN IDE",
    danger: false,
  };
}

export function confirmIcpcParticipantMode(next: "team" | "solo" | "both"): StateConfirmCopy {
  const labels = {
    team: "Team (2–3 members)",
    solo: "Solo (individual contestants)",
    both: "Both (solo and teams)",
  } as const;
  return {
    title: `CHANGE FORMAT TO ${next.toUpperCase()}?`,
    message: `Change contest participant format to ${labels[next]}? This immediately changes how contestants register and appear on the contest page.`,
    confirmLabel: `SET ${next.toUpperCase()}`,
    danger: false,
  };
}

export function confirmIcpcRegistrationMode(next: "self_register" | "staff_managed"): StateConfirmCopy {
  if (next === "self_register") {
    return {
      title: "OPEN SELF-REGISTRATION?",
      message: "Open contest registration? Eligible students will be able to register directly from the public contest page.",
      confirmLabel: "OPEN REGISTRATION",
      danger: false,
    };
  }
  return {
    title: "CLOSE SELF-REGISTRATION?",
    message: "Switch registration to Closed (Staff-managed)? Students will no longer be able to self-register; only staff can import teams or issue passcodes.",
    confirmLabel: "CLOSE REGISTRATION",
    danger: true,
  };
}

export function confirmIcpcScoreboardFreeze(opts: {
  nextFrozen: boolean;
  awaitingApproval?: boolean;
  requireApproval?: boolean;
}): StateConfirmCopy {
  if (opts.nextFrozen) {
    return {
      title: "FREEZE SCOREBOARD NOW?",
      message: "Freeze the public and projector scoreboard now? New submissions and verdicts will appear as pending (?) to contestants and spectators until unfrozen.",
      confirmLabel: "FREEZE SCOREBOARD",
      danger: true,
    };
  }
  const approvalNote = opts.awaitingApproval || opts.requireApproval
    ? " This approves Blind Hour unfreezing and reveals all hidden verdicts immediately on the hall projector and public scoreboard."
    : " All hidden blind-hour verdicts will become visible immediately on the hall projector and public scoreboard.";
  return {
    title: opts.awaitingApproval || opts.requireApproval ? "APPROVE & UNFREEZE SCOREBOARD?" : "UNFREEZE SCOREBOARD?",
    message: `Unfreeze the scoreboard now?${approvalNote}`,
    confirmLabel: opts.awaitingApproval || opts.requireApproval ? "APPROVE & UNFREEZE" : "UNFREEZE NOW",
    danger: true,
  };
}

export function confirmIcpcBlindHourApproval(nextRequireApproval: boolean): StateConfirmCopy {
  if (nextRequireApproval) {
    return {
      title: "REQUIRE UNFREEZE APPROVAL?",
      message: "Require explicit admin approval before unfreezing? The scoreboard will remain frozen after the contest ends until staff manually approves unfreezing.",
      confirmLabel: "ENABLE APPROVAL",
      danger: false,
    };
  }
  return {
    title: "DISABLE UNFREEZE APPROVAL?",
    message: "Turn off Blind Hour unfreeze approval? Once the contest ends, the scoreboard will be allowed to unfreeze automatically without manual staff approval.",
    confirmLabel: "DISABLE APPROVAL",
    danger: true,
  };
}

export function confirmIcpcWorkerAction(
  action: "drain" | "online" | "quarantine",
  workerName: string,
): StateConfirmCopy {
  if (action === "drain") {
    return {
      title: `DRAIN WORKER "${workerName}"?`,
      message: `Set "${workerName}" to Draining? It will finish in-flight jobs and stop claiming new judging jobs until resumed.`,
      confirmLabel: "DRAIN WORKER",
      danger: true,
    };
  }
  if (action === "quarantine") {
    return {
      title: `QUARANTINE WORKER "${workerName}"?`,
      message: `Quarantine "${workerName}" immediately? It will be isolated from the judging fleet and will not claim any jobs until an admin brings it back online.`,
      confirmLabel: "QUARANTINE WORKER",
      danger: true,
    };
  }
  return {
    title: `BRING "${workerName}" ONLINE?`,
    message: `Resume "${workerName}" and allow it to claim judging jobs from the queue again?`,
    confirmLabel: "BRING ONLINE",
    danger: false,
  };
}

export function confirmIcpcProtectionMode(nextEnabled: boolean): StateConfirmCopy {
  if (nextEnabled) {
    return {
      title: "ENABLE CONTEST PROTECTION MODE?",
      message: "Enable site-wide Contest Protection Mode? Anonymous public IDE runs will be paused and spectator scoreboards will be cached for 15s to protect live contest judging.",
      confirmLabel: "ENABLE PROTECTION",
      danger: true,
    };
  }
  return {
    title: "DISABLE CONTEST PROTECTION MODE?",
    message: "Disable Contest Protection Mode? Public IDE runs and live spectator scoreboard polling will resume immediately across Arena.",
    confirmLabel: "DISABLE PROTECTION",
    danger: false,
  };
}

export function confirmIcpcContestDayMode(nextEnabled: boolean): StateConfirmCopy {
  if (nextEnabled) {
    return {
      title: "ENABLE CONTEST DAY MODE?",
      message: "Enable site-wide Contest Day Mode? This applies the 200–300 team scaling preset, enables Contest Protection Mode, pauses background crons/non-ICPC routes, and minimizes chrome.",
      confirmLabel: "ENABLE CONTEST DAY MODE",
      danger: true,
    };
  }
  return {
    title: "DISABLE CONTEST DAY MODE?",
    message: "Disable Contest Day Mode? Normal Arena routes, full chrome, background crons, and public IDE traffic will be restored.",
    confirmLabel: "DISABLE CONTEST DAY MODE",
    danger: false,
  };
}

export type IcpcDayModeSubFlagKey =
  | "pauseProdDeploys"
  | "minimalContestChrome"
  | "pauseCrons"
  | "pausePostHog"
  | "pauseNonIcpcRoutes"
  | "contestProtectionMode";

export function confirmIcpcDayModeSubFlag(key: IcpcDayModeSubFlagKey, nextOn: boolean): StateConfirmCopy {
  switch (key) {
    case "pauseProdDeploys":
      return nextOn
        ? {
            title: "PAUSE ARENA-PROD DEPLOYS?",
            message: "Pause production deploys on arena-prod? This prevents accidental restarts while the contest is running.",
            confirmLabel: "PAUSE DEPLOYS",
            danger: false,
          }
        : {
            title: "RESUME ARENA-PROD DEPLOYS?",
            message: "Resume production deploys on arena-prod? Merging to main will deploy and restart Arena immediately — avoid resuming during a live contest.",
            confirmLabel: "RESUME DEPLOYS",
            danger: true,
          };
    case "minimalContestChrome":
      return nextOn
        ? {
            title: "ENABLE MINIMAL FOCUS CHROME?",
            message: "Switch /icpc/* pages to Minimal Focus Chrome? Top navigation, footer, and non-contest layout queries will be hidden.",
            confirmLabel: "ENABLE MINIMAL CHROME",
            danger: false,
          }
        : {
            title: "RESTORE FULL CHROME?",
            message: "Disable Minimal Focus Chrome? Standard top navigation, footer, and full layout queries will return on /icpc/*.",
            confirmLabel: "RESTORE CHROME",
            danger: false,
          };
    case "pauseCrons":
      return nextOn
        ? {
            title: "PAUSE BACKGROUND CRONS?",
            message: "Pause /api/cron/sync and non-ICPC reminders? Background Codeforces sync and reminder jobs will be skipped until resumed.",
            confirmLabel: "PAUSE CRONS",
            danger: true,
          }
        : {
            title: "RESUME BACKGROUND CRONS?",
            message: "Resume /api/cron/sync and non-ICPC reminders? Scheduled Codeforces syncs and reminders will run again.",
            confirmLabel: "RESUME CRONS",
            danger: false,
          };
    case "pausePostHog":
      return nextOn
        ? {
            title: "PAUSE POSTHOG /INGEST?",
            message: "Pause PostHog telemetry ingestion? /ingest will return 204 No Content and browser capture will be skipped until resumed.",
            confirmLabel: "PAUSE POSTHOG",
            danger: false,
          }
        : {
            title: "RESUME POSTHOG /INGEST?",
            message: "Resume PostHog telemetry ingestion across Arena?",
            confirmLabel: "RESUME POSTHOG",
            danger: false,
          };
    case "pauseNonIcpcRoutes":
      return nextOn
        ? {
            title: "SOFT-PAUSE NON-ICPC ROUTES?",
            message: "Soft-pause /duels, /minidiv, /tournaments, /wrapped, /training, and /shop? Visitors on those pages will see the Contest Day pause notice.",
            confirmLabel: "SOFT-PAUSE ROUTES",
            danger: true,
          }
        : {
            title: "REOPEN NON-ICPC ROUTES?",
            message: "Reopen /duels, /minidiv, /tournaments, /wrapped, /training, and /shop for normal use?",
            confirmLabel: "REOPEN ROUTES",
            danger: false,
          };
    case "contestProtectionMode":
      return nextOn
        ? {
            title: "ENABLE PROTECTION MODE & LOCKDOWN?",
            message: "Enable Contest Protection Mode & Lockdown? Anonymous public IDE runs will be shed and site toys/cats will be hidden to protect live judging.",
            confirmLabel: "ENABLE PROTECTION",
            danger: false,
          }
        : {
            title: "DISABLE PROTECTION MODE & LOCKDOWN?",
            message: "Disable Contest Protection Mode & Lockdown? Anonymous public IDE runs and normal site features will resume immediately — avoid disabling during peak contest load.",
            confirmLabel: "DISABLE PROTECTION",
            danger: true,
          };
  }
}

export function confirmIcpcCustomScaling(): StateConfirmCopy {
  return {
    title: "SAVE CUSTOM SCALING LIMITS?",
    message:
      "Apply your custom VPS capacity limits (SSE caps, campus-NAT login limits, IDE rate limits, and scoreboard cache TTL) right now? Changes take effect immediately with zero restart.",
    confirmLabel: "SAVE CUSTOM LIMITS",
    danger: true,
  };
}

export function confirmIcpcScalingPreset(preset: "standard" | "large"): StateConfirmCopy {
  if (preset === "large") {
    return {
      title: "APPLY 200–300 TEAM PRESET?",
      message: "Apply the Large Contest scaling preset (200–300 teams)? Live VPS SSE caps, campus-NAT login caps, IDE rate limits, and scoreboard cache TTL will update immediately with zero restart.",
      confirmLabel: "APPLY LARGE PRESET",
      danger: false,
    };
  }
  return {
    title: "APPLY STANDARD SCALING PRESET?",
    message: "Reset runtime capacity limits back to the Standard scaling preset? Lower SSE and NAT login caps take effect immediately — avoid switching down while a large contest is live.",
    confirmLabel: "APPLY STANDARD PRESET",
    danger: true,
  };
}

export function confirmIcpcCeremonyToggle(opts: {
  field: "upsolving" | "allowOwnTeamCode" | "allowPublicAccepted";
  next: boolean;
  contestEnded: boolean;
}): StateConfirmCopy {
  if (opts.field === "upsolving") {
    return opts.next
      ? {
          title: "ENABLE POST-CONTEST UPSOLVING?",
          message: "Keep contest problems open for post-contest practice submissions? Official standings remain locked.",
          confirmLabel: "ENABLE UPSOLVING",
          danger: false,
        }
      : {
          title: "DISABLE POST-CONTEST UPSOLVING?",
          message: "Close post-contest upsolving? Contestants will no longer be able to submit practice solutions on this contest.",
          confirmLabel: "DISABLE UPSOLVING",
          danger: true,
        };
  }
  if (opts.field === "allowOwnTeamCode") {
    return opts.next
      ? {
          title: "RELEASE TEAM CONTEST CODE?",
          message: opts.contestEnded
            ? "Release each team's own contest code right now? Teams will immediately gain access to their IDE workspace files, submitted solutions, and .zip export."
            : "Enable team code release after contest end? Each team will be able to download their own IDE files and submissions once the contest ends.",
          confirmLabel: "ENABLE RELEASE",
          danger: false,
        }
      : {
          title: "HIDE TEAM CONTEST CODE?",
          message: "Turn off team contest code release? Teams will no longer see the “Our Code” tab or download their contest files.",
          confirmLabel: "DISABLE RELEASE",
          danger: true,
        };
  }
  return opts.next
    ? {
        title: "PUBLISH ACCEPTED SOLUTIONS PUBLICLY?",
        message: opts.contestEnded
          ? "Publish all non-disqualified teams' Accepted (AC) solutions publicly right now? Anyone will be able to browse and read accepted submissions immediately."
          : "Schedule Accepted (AC) solutions to become public after contest end? Once the contest ends, anyone will be able to browse accepted submissions.",
        confirmLabel: "PUBLISH AC SOLUTIONS",
        danger: true,
      }
    : {
        title: "MAKE ACCEPTED SOLUTIONS PRIVATE?",
        message: "Hide public Accepted (AC) solutions? Public viewers will no longer be able to browse accepted submissions.",
        confirmLabel: "MAKE PRIVATE",
        danger: false,
      };
}

export function confirmHiitStatus(opts: {
  editionName: string;
  current: "draft" | "active" | "finished";
  next: "draft" | "active" | "finished";
  notifyLaunch: boolean;
}): StateConfirmCopy {
  if (opts.next === "active") {
    const broadcastNote =
      opts.current === "draft"
        ? opts.notifyLaunch
          ? " A Discord launch announcement and in-app member launch notification will be sent."
          : " A Discord launch announcement will still be posted (in-app member notifications are off)."
        : "";
    return {
      title: `ACTIVATE "${opts.editionName}"?`,
      message: `Set "${opts.editionName}" to Active (Live)? It will appear live on /hiit and be highlighted on the Home page.${broadcastNote}`,
      confirmLabel: "SET ACTIVE (LIVE)",
      danger: false,
    };
  }
  if (opts.next === "finished") {
    return {
      title: `FINISH "${opts.editionName}"?`,
      message: `Mark "${opts.editionName}" as Finished? Active campaign enrollment will close and the campaign will move to the archive on /hiit (members can still upsolve).`,
      confirmLabel: "MARK FINISHED",
      danger: true,
    };
  }
  return {
    title: `REVERT "${opts.editionName}" TO DRAFT?`,
    message: `Move "${opts.editionName}" back to Draft? Students will immediately stop seeing this campaign on /hiit and the Home page.`,
    confirmLabel: "MOVE TO DRAFT",
    danger: true,
  };
}

export function confirmLectureStatus(opts: {
  lectureTitle: string;
  next: "draft" | "live" | "published";
  willAnnounceDiscord: boolean;
}): StateConfirmCopy {
  if (opts.next === "published") {
    const discordNote = opts.willAnnounceDiscord
      ? " This will also post an announcement in Discord."
      : "";
    return {
      title: opts.willAnnounceDiscord ? "PUBLISH LECTURE & ANNOUNCE?" : "PUBLISH LECTURE?",
      message: `Publish "${opts.lectureTitle}" so it is visible to all members?${discordNote}`,
      confirmLabel: opts.willAnnounceDiscord ? "PUBLISH & ANNOUNCE" : "PUBLISH",
      danger: false,
    };
  }
  if (opts.next === "live") {
    return {
      title: "SET LECTURE TO LIVE NOW?",
      message: `Mark "${opts.lectureTitle}" as Live Now? It will be highlighted to students for follow-along during the session.`,
      confirmLabel: "SET LIVE NOW",
      danger: false,
    };
  }
  return {
    title: "REVERT LECTURE TO DRAFT?",
    message: `Move "${opts.lectureTitle}" back to Draft? Students will immediately lose access to this lecture and its problems until published again.`,
    confirmLabel: "MOVE TO DRAFT",
    danger: true,
  };
}

export function confirmFormStatus(opts: {
  formTitle: string;
  next: "draft" | "open" | "closed";
  autoCreateTeamsOnClose?: boolean;
}): StateConfirmCopy {
  if (opts.next === "open") {
    return {
      title: "PUBLISH FORM?",
      message: `Open "${opts.formTitle}" for submissions? Anyone with access to the form link will be able to submit responses immediately.`,
      confirmLabel: "PUBLISH FORM",
      danger: false,
    };
  }
  if (opts.next === "closed") {
    const teamsNote = opts.autoCreateTeamsOnClose
      ? " Arena Teams (/teams) will also be created automatically for multi-member teams."
      : "";
    return {
      title: "CLOSE FORM?",
      message: `Close "${opts.formTitle}"? Students will no longer be able to submit responses.${teamsNote}`,
      confirmLabel: "CLOSE FORM",
      danger: true,
    };
  }
  return {
    title: "MOVE FORM TO DRAFT?",
    message: `Set "${opts.formTitle}" back to Draft? The form will be hidden from respondents until published again.`,
    confirmLabel: "MOVE TO DRAFT",
    danger: true,
  };
}

export function confirmFeaturePolicyToggle(opts: {
  featureLabel: string;
  featureKey: string;
  nextOn: boolean;
}): StateConfirmCopy {
  if (!opts.nextOn) {
    return {
      title: `DISABLE "${opts.featureLabel.toUpperCase()}"?`,
      message: `Disable the "${opts.featureLabel}" (${opts.featureKey}) feature site-wide? Regular users will immediately lose access to this module until re-enabled.`,
      confirmLabel: "DISABLE FEATURE",
      danger: true,
    };
  }
  return {
    title: `ENABLE "${opts.featureLabel.toUpperCase()}"?`,
    message: `Re-enable the "${opts.featureLabel}" (${opts.featureKey}) feature? It will immediately become available according to its policy rules.`,
    confirmLabel: "ENABLE FEATURE",
    danger: false,
  };
}

export function confirmExperimentToggle(opts: {
  name: string;
  key: string;
  nextRunning: boolean;
}): StateConfirmCopy {
  if (opts.nextRunning) {
    return {
      title: `START EXPERIMENT "${opts.name}"?`,
      message: `Set experiment "${opts.name}" (${opts.key}) to Running? Eligible users will immediately be bucketed into its active variants.`,
      confirmLabel: "START EXPERIMENT",
      danger: false,
    };
  }
  return {
    title: `PAUSE EXPERIMENT "${opts.name}"?`,
    message: `Pause experiment "${opts.name}" (${opts.key})? Traffic will fall back to the default variant until resumed.`,
    confirmLabel: "PAUSE EXPERIMENT",
    danger: true,
  };
}

export function confirmWrappedStatus(year: number, next: "draft" | "live" | "archived"): StateConfirmCopy {
  if (next === "live") {
    return {
      title: `SET WRAPPED ${year} TO LIVE?`,
      message: `Publish PXL Wrapped ${year} as LIVE? It will become publicly visible to all members and visitors.`,
      confirmLabel: "SET LIVE",
      danger: false,
    };
  }
  if (next === "archived") {
    return {
      title: `ARCHIVE WRAPPED ${year}?`,
      message: `Switch PXL Wrapped ${year} to ARCHIVED (public read-only archive)?`,
      confirmLabel: "SET ARCHIVED",
      danger: false,
    };
  }
  return {
    title: `REVERT WRAPPED ${year} TO DRAFT?`,
    message: `Move PXL Wrapped ${year} back to DRAFT? Public visitors and members will no longer be able to view it (admins & devs preview only).`,
    confirmLabel: "SET DRAFT",
    danger: true,
  };
}
