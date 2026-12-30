import type { ContestClassId } from "@pxl/rating";
import type { IcpcJudgeBackend, IcpcJudgingMode } from "./icpc-rules";
import type { IcpcParticipantMode, IcpcRegistrationMode } from "./icpc-registration";

export type ContestTemplateId = "psut_lab" | "solo_rated" | "practice_mashup";

export type ContestTemplatePreset = {
  id: ContestTemplateId;
  icon: string;
  label: string;
  description: string;
  participantMode: IcpcParticipantMode;
  registrationMode: IcpcRegistrationMode;
  autoCreateForm: boolean;
  arenaRated: boolean;
  contestClass: ContestClassId;
  durationHours: string;
  freezeMinutesBeforeEnd: number;
  idePolicy: "strict_ide" | "open_ide";
  judgingMode: IcpcJudgingMode;
  judgeBackend: IcpcJudgeBackend;
  deliveryMode: "onsite" | "online";
  venue: string;
};

export const CONTEST_TEMPLATE_PRESETS: readonly ContestTemplatePreset[] = [
  {
    id: "psut_lab",
    icon: "🏛",
    label: "PSUT Lab ICPC",
    description: "5h onsite team contest, Strict IDE, linked Registration Form, 60m blind hour.",
    participantMode: "team",
    registrationMode: "self_register",
    autoCreateForm: true,
    arenaRated: false,
    contestClass: "bo",
    durationHours: "5",
    freezeMinutesBeforeEnd: 60,
    idePolicy: "strict_ide",
    judgingMode: "auto",
    judgeBackend: "native",
    deliveryMode: "onsite",
    venue: "PSUT Labs",
  },
  {
    id: "solo_rated",
    icon: "⚡",
    label: "Solo Rated Round",
    description: "2.5h online individual round, 1-click self-register, Arena Rating enabled.",
    participantMode: "solo",
    registrationMode: "self_register",
    autoCreateForm: false,
    arenaRated: true,
    contestClass: "bo",
    durationHours: "2.5",
    freezeMinutesBeforeEnd: 0,
    idePolicy: "open_ide",
    judgingMode: "auto",
    judgeBackend: "native",
    deliveryMode: "online",
    venue: "Online",
  },
  {
    id: "practice_mashup",
    icon: "🧪",
    label: "Practice / Mashup",
    description: "3h open practice for teams or solo, Open IDE, unrated, no scoreboard freeze.",
    participantMode: "both",
    registrationMode: "self_register",
    autoCreateForm: false,
    arenaRated: false,
    contestClass: "bo",
    durationHours: "3",
    freezeMinutesBeforeEnd: 0,
    idePolicy: "open_ide",
    judgingMode: "auto",
    judgeBackend: "native",
    deliveryMode: "online",
    venue: "Online",
  },
] as const;

export const CONTEST_TEMPLATE_MAP: Record<ContestTemplateId, ContestTemplatePreset> = {
  psut_lab: CONTEST_TEMPLATE_PRESETS[0]!,
  solo_rated: CONTEST_TEMPLATE_PRESETS[1]!,
  practice_mashup: CONTEST_TEMPLATE_PRESETS[2]!,
};

export type CloneableContestOption = {
  id: string;
  slug: string;
  title: string;
  participantMode: IcpcParticipantMode;
  registrationMode: IcpcRegistrationMode;
  durationHours: number;
  freezeMinutesBeforeEnd: number;
  idePolicy: "strict_ide" | "open_ide";
  judgingMode: IcpcJudgingMode;
  judgeBackend: IcpcJudgeBackend;
  arenaRated: boolean;
  contestClass: ContestClassId | null;
  deliveryMode: string;
  venue: string;
};

/** Compute form field defaults when cloning a previous ICPC contest. */
export function buildCloneFormDefaults(source: CloneableContestOption): {
  participantMode: IcpcParticipantMode;
  registrationMode: IcpcRegistrationMode;
  autoCreateForm: boolean;
  arenaRated: boolean;
  contestClass: ContestClassId;
  durationHours: string;
  freezeMinutesBeforeEnd: number;
  idePolicy: "strict_ide" | "open_ide";
  judgingMode: IcpcJudgingMode;
  judgeBackend: IcpcJudgeBackend;
  deliveryMode: "onsite" | "online";
  venue: string;
} {
  const clampedHours = Math.max(0.5, Math.min(24, Math.round(source.durationHours * 2) / 2 || 5));
  return {
    participantMode: source.participantMode,
    registrationMode: source.registrationMode,
    autoCreateForm: source.registrationMode === "self_register" && source.participantMode !== "solo",
    arenaRated: source.participantMode === "solo" && source.arenaRated,
    contestClass: source.contestClass ?? "bo",
    durationHours: String(clampedHours),
    freezeMinutesBeforeEnd: Math.max(0, Math.round(source.freezeMinutesBeforeEnd)),
    idePolicy: source.idePolicy === "open_ide" ? "open_ide" : "strict_ide",
    judgingMode: source.judgingMode,
    judgeBackend: source.judgeBackend,
    deliveryMode: source.deliveryMode === "online" ? "online" : "onsite",
    venue: source.venue || (source.deliveryMode === "online" ? "Online" : "PSUT Labs"),
  };
}
