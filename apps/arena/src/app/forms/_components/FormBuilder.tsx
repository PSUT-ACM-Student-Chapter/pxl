"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { PendingConfirmModal, type PendingConfirm } from "@/components/ConfirmButton";
import { confirmFormStatus } from "@/lib/state-confirm";
import {
  detectFlowIssues,
  EVENT_MODES,
  FORM_BLOCK_TEMPLATES,
  FORM_CATEGORIES,
  FORM_TEMPLATES,
  groupSectionItems,
  makeId,
  nextIncrementedTitle,
  PREFILL_SOURCES,
  QUESTION_TYPES,
  resolveTeamPolicy,
  slugifyFormTitle,
  type AllowedTeamSize,
  type BranchTarget,
  type EventMode,
  type FormAccess,
  type FormBlock,
  type FormBlockTemplate,
  type FormCategory,
  type FormEventDetails,
  type FormQuestion,
  type FormSchema,
  type FormSection,
  type FormStatus,
  type FormTemplate,
  type PrefillSource,
  type QuestionType,
  type VisibilityOperator,
} from "@/lib/form-schema";
import {
  deleteFormBlockTemplateAction,
  saveFormAction,
  saveFormBlockTemplateAction,
  saveFormTemplateAction,
  type DeadlineNudgeConfig,
} from "../actions";
import { CopyShareButton } from "./CopyShareButton";
import { DateTimeField } from "./DateTimeField";
import { FormRunner } from "./FormRunner";

export type InitialFormData = {
  id?: string;
  slug: string;
  title: string;
  description: string;
  category: FormCategory;
  status: FormStatus;
  access: FormAccess;
  listed: boolean;
  allowMultiple: boolean;
  maxResponses: number | null;
  maxUsers?: number | null;
  allowUserCapOverflow?: boolean;
  closesAt: string; // Amman datetime-local string or ""
  autoCreateTeamsOnClose?: boolean;
  confirmationMessage: string;
  deadlineNudge?: DeadlineNudgeConfig;
  schema: FormSchema;
};

type BuilderTab = "questions" | "settings" | "preview";

function cloneSchema(schema: FormSchema): FormSchema {
  return JSON.parse(JSON.stringify(schema)) as FormSchema;
}

function defaultQuestion(type: QuestionType = "short_text"): FormQuestion {
  const base: FormQuestion = {
    id: makeId("q"),
    type,
    label: "",
    required: false,
  };
  if (QUESTION_TYPES[type].hasOptions) {
    base.options = [
      { id: makeId("opt"), label: "Option 1" },
      { id: makeId("opt"), label: "Option 2" },
    ];
  }
  if (type === "linear_scale") {
    base.min = 1;
    base.max = 5;
  }
  return base;
}

function branchToString(target: BranchTarget | undefined): string {
  if (!target || target === "continue") return "continue";
  if (target === "submit") return "submit";
  return `goto:${target.goto}`;
}

function stringToBranch(val: string): BranchTarget {
  if (val === "submit") return "submit";
  if (val.startsWith("goto:")) return { goto: val.slice(5) };
  return "continue";
}

function branchPillLabel(target: BranchTarget | undefined, sections: FormSection[]): string | null {
  if (!target || target === "continue") return null;
  if (target === "submit") return "→ Submit form";
  const idx = sections.findIndex((s) => s.id === target.goto);
  if (idx === -1) return "→ (deleted section)";
  const title = sections[idx].title.trim();
  return `→ Section ${idx + 1}${title ? `: ${title}` : ""}`;
}

export function FormBuilder({
  initial,
  isNew = false,
  appOrigin = "",
  responseCount = 0,
  savedTemplates = [],
  savedBlockTemplates = [],
  initialTemplateId = "blank",
}: {
  initial: InitialFormData;
  isNew?: boolean;
  appOrigin?: string;
  responseCount?: number;
  savedTemplates?: FormTemplate[];
  savedBlockTemplates?: FormBlockTemplate[];
  initialTemplateId?: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<BuilderTab>("questions");
  const [splitPreview, setSplitPreview] = useState(false);

  const [formId, setFormId] = useState<string | undefined>(initial.id);
  const [title, setTitle] = useState(initial.title);
  const [slug, setSlug] = useState(initial.slug);
  const [savedSlug, setSavedSlug] = useState(initial.slug);
  const [slugTouched, setSlugTouched] = useState(!isNew && Boolean(initial.slug));
  const [description, setDescription] = useState(initial.description);
  const [category, setCategory] = useState<FormCategory>(initial.category);
  const [status, setStatus] = useState<FormStatus>(initial.status);
  const [savedStatus, setSavedStatus] = useState<FormStatus>(initial.status);
  const [access, setAccess] = useState<FormAccess>(initial.access);
  const [listed, setListed] = useState(initial.listed);
  const [allowMultiple, setAllowMultiple] = useState(initial.allowMultiple);
  const [notifyMembers, setNotifyMembers] = useState(false);
  const [forceEmail, setForceEmail] = useState(false);
  const [maxResponses, setMaxResponses] = useState<string>(
    initial.maxResponses != null ? String(initial.maxResponses) : "",
  );
  const [maxUsers, setMaxUsers] = useState<string>(
    initial.maxUsers != null ? String(initial.maxUsers) : "",
  );
  const [allowUserCapOverflow, setAllowUserCapOverflow] = useState<boolean>(
    Boolean(initial.allowUserCapOverflow),
  );
  const [closesAt, setClosesAt] = useState(initial.closesAt);
  const [autoCreateTeamsOnClose, setAutoCreateTeamsOnClose] = useState<boolean>(
    Boolean(initial.autoCreateTeamsOnClose),
  );
  const [nudgeEnabled, setNudgeEnabled] = useState<boolean>(
    initial.deadlineNudge?.enabled ?? Boolean(initial.closesAt),
  );
  const [nudgeTouched, setNudgeTouched] = useState<boolean>(Boolean(initial.deadlineNudge));
  const [nudgeHoursBefore, setNudgeHoursBefore] = useState<number>(initial.deadlineNudge?.hoursBefore ?? 24);
  const [nudgeNote, setNudgeNote] = useState<string>(initial.deadlineNudge?.customNote ?? "");
  const [confirmationMessage, setConfirmationMessage] = useState(initial.confirmationMessage);
  const [schema, setSchema] = useState<FormSchema>(() => cloneSchema(initial.schema));
  const [customBlockTemplates, setCustomBlockTemplates] = useState<FormBlockTemplate[]>(savedBlockTemplates);
  const [blockPickerSecIdx, setBlockPickerSecIdx] = useState<number | null>(null);
  const [activeTemplate, setActiveTemplate] = useState<string>(isNew ? initialTemplateId : "");
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [showTemplates, setShowTemplates] = useState<boolean>(isNew && initialTemplateId === "blank");
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(
    initial.schema.sections[0]?.questions[0]?.id ?? null,
  );
  const [dragInfo, setDragInfo] = useState<{ secIdx: number; qIdx: number } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);

  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const allTemplates = [...savedTemplates, ...FORM_TEMPLATES];
  const allBlockTemplates = [...customBlockTemplates, ...FORM_BLOCK_TEMPLATES];
  const flowIssues = detectFlowIssues(schema.sections);
  const effectiveSlug = slugifyFormTitle(slug) || slugifyFormTitle(title) || "my-form";
  const allQs = schema.sections.flatMap((s) => s.questions);
  const eventDetails: FormEventDetails = schema.eventDetails ?? { enabled: false, showTime: true };

  function markDirty() {
    setDirty(true);
    setMessage(null);
  }

  function updateEventDetails(updater: (prev: FormEventDetails) => FormEventDetails) {
    setSchema((prev) => {
      const next = updater(prev.eventDetails ?? { enabled: false, showTime: true });
      return { ...prev, eventDetails: next };
    });
    markDirty();
  }

  function insertBlockFromTemplate(secIdx: number, tpl: FormBlockTemplate) {
    const newBlockId = makeId("blk");
    const newBlock: FormBlock = {
      id: newBlockId,
      title: tpl.title || tpl.name,
      ...(tpl.description ? { description: tpl.description } : {}),
    };
    const newQuestions: FormQuestion[] = tpl.questions.map((q) => ({
      ...JSON.parse(JSON.stringify(q)),
      id: makeId("q"),
      blockId: newBlockId,
      options: q.options?.map((o) => ({ ...o, id: makeId("opt") })),
    }));
    setSchema((prev) => ({
      ...prev,
      sections: prev.sections.map((s, i) =>
        i === secIdx
          ? {
              ...s,
              blocks: [...(s.blocks ?? []), newBlock],
              questions: [...s.questions, ...newQuestions],
            }
          : s,
      ),
    }));
    setBlockPickerSecIdx(null);
    if (newQuestions[0]) setActiveQuestionId(newQuestions[0].id);
    markDirty();
  }

  function addQuestionToBlock(secIdx: number, blockId: string) {
    const q: FormQuestion = { ...defaultQuestion("short_text"), blockId };
    setSchema((prev) => ({
      ...prev,
      sections: prev.sections.map((s, i) => {
        if (i !== secIdx) return s;
        const qs = [...s.questions];
        let insertAt = qs.length;
        for (let idx = qs.length - 1; idx >= 0; idx--) {
          if (qs[idx].blockId === blockId) {
            insertAt = idx + 1;
            break;
          }
        }
        qs.splice(insertAt, 0, q);
        return { ...s, questions: qs };
      }),
    }));
    setActiveQuestionId(q.id);
    markDirty();
  }

  function updateBlock(secIdx: number, blockId: string, updater: (b: FormBlock) => FormBlock) {
    setSchema((prev) => ({
      ...prev,
      sections: prev.sections.map((s, i) =>
        i === secIdx
          ? { ...s, blocks: (s.blocks ?? []).map((b) => (b.id === blockId ? updater(b) : b)) }
          : s,
      ),
    }));
    markDirty();
  }

  function duplicateBlock(secIdx: number, blockId: string) {
    const sec = schema.sections[secIdx];
    const origBlock = sec?.blocks?.find((b) => b.id === blockId);
    if (!sec || !origBlock) return;
    const origQuestions = sec.questions.filter((q) => q.blockId === blockId);
    const newBlockId = makeId("blk");
    const clonedBlock: FormBlock = {
      id: newBlockId,
      title: nextIncrementedTitle(origBlock.title),
      ...(origBlock.description ? { description: origBlock.description } : {}),
    };
    const clonedQuestions: FormQuestion[] = origQuestions.map((q) => ({
      ...(JSON.parse(JSON.stringify(q)) as FormQuestion),
      id: makeId("q"),
      blockId: newBlockId,
      options: q.options?.map((o) => ({ ...o, id: makeId("opt") })),
    }));
    setSchema((prev) => ({
      ...prev,
      sections: prev.sections.map((s, i) => {
        if (i !== secIdx) return s;
        const blocks = [...(s.blocks ?? [])];
        const bIdx = blocks.findIndex((b) => b.id === blockId);
        blocks.splice(bIdx >= 0 ? bIdx + 1 : blocks.length, 0, clonedBlock);
        const qs = [...s.questions];
        let insertAt = qs.length;
        for (let idx = qs.length - 1; idx >= 0; idx--) {
          if (qs[idx].blockId === blockId) {
            insertAt = idx + 1;
            break;
          }
        }
        qs.splice(insertAt, 0, ...clonedQuestions);
        return { ...s, blocks, questions: qs };
      }),
    }));
    if (clonedQuestions[0]) setActiveQuestionId(clonedQuestions[0].id);
    markDirty();
  }

  function moveBlock(secIdx: number, blockId: string, dir: -1 | 1) {
    setSchema((prev) => ({
      ...prev,
      sections: prev.sections.map((s, i) => {
        if (i !== secIdx) return s;
        const items = groupSectionItems(s);
        const itemIdx = items.findIndex((it) => it.kind === "block" && it.block.id === blockId);
        const targetIdx = itemIdx + dir;
        if (itemIdx < 0 || targetIdx < 0 || targetIdx >= items.length) return s;
        const reordered = [...items];
        const [moved] = reordered.splice(itemIdx, 1);
        reordered.splice(targetIdx, 0, moved);
        const nextQuestions: FormQuestion[] = [];
        const nextBlocks: FormBlock[] = [];
        for (const it of reordered) {
          if (it.kind === "question") {
            nextQuestions.push(it.question);
          } else {
            nextBlocks.push(it.block);
            for (const entry of it.questions) nextQuestions.push(entry.question);
          }
        }
        return { ...s, blocks: nextBlocks, questions: nextQuestions };
      }),
    }));
    markDirty();
  }

  function ungroupBlock(secIdx: number, blockId: string) {
    setSchema((prev) => ({
      ...prev,
      sections: prev.sections.map((s, i) =>
        i === secIdx
          ? {
              ...s,
              blocks: (s.blocks ?? []).filter((b) => b.id !== blockId),
              questions: s.questions.map((q) => (q.blockId === blockId ? { ...q, blockId: undefined } : q)),
            }
          : s,
      ),
    }));
    markDirty();
  }

  function deleteBlock(secIdx: number, blockId: string) {
    const sec = schema.sections[secIdx];
    if (!sec) return;
    const blockCount = sec.questions.filter((q) => q.blockId === blockId).length;
    if (allQs.length - blockCount < 1) {
      setMessage({ kind: "error", text: "A form needs at least one question." });
      return;
    }
    setSchema((prev) => ({
      ...prev,
      sections: prev.sections.map((s, i) =>
        i === secIdx
          ? {
              ...s,
              blocks: (s.blocks ?? []).filter((b) => b.id !== blockId),
              questions: s.questions.filter((q) => q.blockId !== blockId),
            }
          : s,
      ),
    }));
    markDirty();
  }

  function handleSaveBlockAsTemplate(secIdx: number, blockId: string) {
    const sec = schema.sections[secIdx];
    const block = sec?.blocks?.find((b) => b.id === blockId);
    if (!sec || !block) return;
    const blockQs = sec.questions.filter((q) => q.blockId === blockId);
    if (blockQs.length === 0) {
      setMessage({ kind: "error", text: "Add at least one field to this block before saving it as a template." });
      return;
    }
    const suggested = block.title.trim() || "Custom Block";
    const name = window.prompt("Block template name (reusable across all forms):", suggested);
    if (!name || !name.trim()) return;
    setMessage(null);
    startTransition(async () => {
      const res = await saveFormBlockTemplateAction({
        name: name.trim(),
        title: block.title.trim() || name.trim(),
        description: block.description,
        questions: blockQs.map(({ id: _id, blockId: _bId, visibilityRule: _vis, ...rest }) => {
          void _id;
          void _bId;
          void _vis;
          return rest;
        }),
      });
      if (!res.ok) {
        setMessage({ kind: "error", text: res.error });
        return;
      }
      setCustomBlockTemplates((prev) => [res.template, ...prev]);
      setMessage({ kind: "ok", text: `Saved "${res.template.name}" as a reusable block template.` });
    });
  }

  function handleDeleteBlockTemplate(tplId: string, tplName: string) {
    setPendingConfirm({
      title: "DELETE BLOCK TEMPLATE",
      message: `Delete saved block template "${tplName}"?`,
      confirmLabel: "DELETE TEMPLATE",
      onConfirm: () => {
        startTransition(async () => {
          const res = await deleteFormBlockTemplateAction(tplId);
          if (res.ok) {
            setCustomBlockTemplates((prev) => prev.filter((t) => t.id !== tplId));
          }
        });
      },
    });
  }

  function applyTemplate(templateId: string) {
    const tpl = allTemplates.find((t) => t.id === templateId);
    if (!tpl) return;
    const cloned = cloneSchema(tpl.schema);
    setActiveTemplate(tpl.id);
    setTitle(tpl.title);
    if (!slugTouched) setSlug(slugifyFormTitle(tpl.title));
    setDescription(tpl.description);
    setCategory(tpl.category);
    setAccess(tpl.access);
    setConfirmationMessage(tpl.confirmationMessage);
    setSchema(cloned);
    setActiveQuestionId(cloned.sections[0]?.questions[0]?.id ?? null);
    setShowTemplates(false);
    markDirty();
  }

  function handleSaveAsTemplate() {
    setMoreOpen(false);
    const suggested = title.trim() ? `${title.trim()} Template` : "New Club Template";
    const name = window.prompt("Template name (reusable by admins, training managers & committee):", suggested);
    if (!name || !name.trim()) return;
    setMessage(null);
    startTransition(async () => {
      const res = await saveFormTemplateAction({
        name: name.trim(),
        blurb: description.trim().split("\n")[0]?.slice(0, 160) || undefined,
        category,
        access,
        title: title.trim() || name.trim(),
        description,
        confirmationMessage,
        schema,
      });
      if (!res.ok) {
        setMessage({ kind: "error", text: res.error });
      } else {
        setMessage({ kind: "ok", text: `Saved reusable template "${name.trim()}"!` });
      }
    });
  }

  function updateSection(secIdx: number, updater: (s: FormSection) => FormSection) {
    setSchema((prev) => ({
      ...prev,
      sections: prev.sections.map((s, i) => (i === secIdx ? updater(s) : s)),
    }));
    markDirty();
  }

  function addSection() {
    const q = defaultQuestion("short_text");
    const newSec: FormSection = {
      id: makeId("sec"),
      title: `Section ${schema.sections.length + 1}`,
      description: "",
      afterAction: "continue",
      questions: [q],
    };
    setSchema((prev) => ({ ...prev, sections: [...prev.sections, newSec] }));
    setActiveQuestionId(q.id);
    markDirty();
  }

  function moveSection(secIdx: number, dir: -1 | 1) {
    const target = secIdx + dir;
    if (target < 0 || target >= schema.sections.length) return;
    setSchema((prev) => {
      const next = [...prev.sections];
      [next[secIdx], next[target]] = [next[target], next[secIdx]];
      return { ...prev, sections: next };
    });
    markDirty();
  }

  function deleteSection(secIdx: number) {
    if (schema.sections.length <= 1) return;
    const sec = schema.sections[secIdx];
    const secName = sec.title.trim() || `Section ${secIdx + 1}`;
    const qNote = sec.questions.length > 0 ? ` and its ${sec.questions.length} question${sec.questions.length === 1 ? "" : "s"}` : "";
    const respNote = responseCount > 0 ? " Existing responses for those questions will no longer show in the editor." : "";
    const removedId = sec.id;
    setPendingConfirm({
      title: "DELETE SECTION",
      message: `Delete "${secName}"${qNote}?${respNote}`,
      confirmLabel: "DELETE SECTION",
      onConfirm: () => {
        setSchema((prev) => ({
          ...prev,
          sections: prev.sections
            .filter((s) => s.id !== removedId)
            .map((s) => ({
              ...s,
              afterAction: typeof s.afterAction === "object" && s.afterAction.goto === removedId ? "continue" : s.afterAction,
              questions: s.questions.map((q) => ({
                ...q,
                options: q.options?.map((o) =>
                  typeof o.next === "object" && o.next.goto === removedId ? { ...o, next: "continue" as const } : o,
                ),
              })),
            })),
        }));
        markDirty();
      },
    });
  }

  function addQuestion(secIdx: number, type: QuestionType = "short_text") {
    const q = defaultQuestion(type);
    updateSection(secIdx, (s) => ({ ...s, questions: [...s.questions, q] }));
    setActiveQuestionId(q.id);
  }

  function updateQuestion(secIdx: number, qIdx: number, updater: (q: FormQuestion) => FormQuestion) {
    updateSection(secIdx, (s) => ({
      ...s,
      questions: s.questions.map((q, i) => (i === qIdx ? updater(q) : q)),
    }));
  }

  function moveQuestion(secIdx: number, qIdx: number, dir: -1 | 1) {
    updateSection(secIdx, (s) => {
      const target = qIdx + dir;
      if (target < 0 || target >= s.questions.length) return s;
      const next = [...s.questions];
      [next[qIdx], next[target]] = [next[target], next[qIdx]];
      return { ...s, questions: next };
    });
  }

  function reorderQuestion(secIdx: number, fromIdx: number, toIdx: number) {
    if (fromIdx === toIdx) return;
    updateSection(secIdx, (s) => {
      const next = [...s.questions];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { ...s, questions: next };
    });
  }

  function duplicateQuestion(secIdx: number, qIdx: number) {
    const orig = schema.sections[secIdx]?.questions[qIdx];
    if (!orig) return;
    const copy: FormQuestion = {
      ...JSON.parse(JSON.stringify(orig)),
      id: makeId("q"),
      options: orig.options?.map((o) => ({ ...o, id: makeId("opt") })),
    };
    updateSection(secIdx, (s) => {
      const next = [...s.questions];
      next.splice(qIdx + 1, 0, copy);
      return { ...s, questions: next };
    });
    setActiveQuestionId(copy.id);
  }

  function deleteQuestion(secIdx: number, qIdx: number) {
    const q = schema.sections[secIdx]?.questions[qIdx];
    if (!q) return;
    const label = q.label.trim() || "Untitled question";
    const respNote = responseCount > 0 ? " Existing answers to this question will be hidden from the summary." : "";
    const removedId = q.id;
    setPendingConfirm({
      title: "DELETE QUESTION",
      message: `Delete question "${label}"?${respNote}`,
      confirmLabel: "DELETE QUESTION",
      onConfirm: () => {
        setSchema((prev) => ({
          ...prev,
          sections: prev.sections.map((s) => ({
            ...s,
            questions: s.questions
              .filter((item) => item.id !== removedId)
              .map((item) => (item.visibilityRule?.questionId === removedId ? { ...item, visibilityRule: undefined } : item)),
          })),
        }));
        if (activeQuestionId === removedId) setActiveQuestionId(null);
        markDirty();
      },
    });
  }

  function validateNumericCaps(): boolean {
    const parsedMax = maxResponses.trim() ? Number(maxResponses.trim()) : null;
    if (parsedMax !== null && (!Number.isInteger(parsedMax) || parsedMax < 1)) {
      setMessage({ kind: "error", text: "Max responses must be a positive whole number." });
      setTab("settings");
      return false;
    }
    const parsedMaxUsers = maxUsers.trim() ? Number(maxUsers.trim()) : null;
    if (parsedMaxUsers !== null && (!Number.isInteger(parsedMaxUsers) || parsedMaxUsers < 1)) {
      setMessage({ kind: "error", text: "Max participants must be a positive whole number." });
      setTab("settings");
      return false;
    }
    return true;
  }

  function handleSave(overrideStatus?: FormStatus) {
    if (pending) return;
    setMessage(null);
    const nextStatus = overrideStatus ?? status;
    if (!validateNumericCaps()) return;
    const parsedMax = maxResponses.trim() ? Number(maxResponses.trim()) : null;
    const parsedMaxUsers = maxUsers.trim() ? Number(maxUsers.trim()) : null;

    startTransition(async () => {
      const res = await saveFormAction({
        id: formId,
        title,
        slug: slugTouched ? slug : undefined,
        description,
        category,
        status: nextStatus,
        access,
        listed,
        allowMultiple,
        maxResponses: parsedMax,
        maxUsers: parsedMaxUsers,
        allowUserCapOverflow: parsedMaxUsers !== null ? allowUserCapOverflow : false,
        closesAt: closesAt || undefined,
        autoCreateTeamsOnClose,
        confirmationMessage,
        notifyMembers,
        forceEmail,
        deadlineNudge: {
          enabled: nudgeEnabled && Boolean(closesAt),
          hoursBefore: nudgeHoursBefore,
          cooldownHours: 12,
          customNote: nudgeNote.trim() || undefined,
        },
        schema,
      });
      if (!res.ok) {
        setMessage({ kind: "error", text: res.error });
        return;
      }
      const prevSavedSlug = savedSlug;
      setFormId(res.id);
      setSlug(res.slug);
      setSavedSlug(res.slug);
      setSlugTouched(false);
      setStatus(nextStatus);
      setSavedStatus(nextStatus);
      setDirty(false);
      if (nextStatus === "open" && notifyMembers) {
        setNotifyMembers(false);
        setForceEmail(false);
      }
      setMessage({
        kind: "ok",
        text: overrideStatus === "open" ? "Published! Students can fill this form now." : "Saved.",
      });
      if (isNew || (prevSavedSlug && res.slug !== prevSavedSlug)) {
        router.replace(`/forms/${res.slug}/edit`);
      }
    });
  }

  function earlierQuestions(secIdx: number, qIdx: number): FormQuestion[] {
    const list: FormQuestion[] = [];
    for (let si = 0; si <= secIdx; si++) {
      const qs = schema.sections[si].questions;
      const limit = si === secIdx ? qIdx : qs.length;
      for (let qi = 0; qi < limit; qi++) {
        const q = qs[qi];
        if (q.label.trim()) list.push(q);
      }
    }
    return list;
  }

  const showSplit = tab === "questions" && splitPreview;
  const teamPolicy = resolveTeamPolicy(schema.teamFinder);

  function toggleAllowedTeamSize(size: AllowedTeamSize) {
    const has = teamPolicy.allowedSizes.includes(size);
    if (has && teamPolicy.allowedSizes.length === 1) return;
    const nextSizes = (
      has ? teamPolicy.allowedSizes.filter((s) => s !== size) : [...teamPolicy.allowedSizes, size].sort()
    ) as AllowedTeamSize[];
    const nextMax = nextSizes[nextSizes.length - 1] ?? 3;
    setSchema((prev) => ({
      ...prev,
      teamFinder: {
        ...prev.teamFinder,
        enabled: true,
        allowedSizes: nextSizes,
        teamSize: nextMax,
        allowPairSearch: nextSizes.includes(3) ? (prev.teamFinder?.allowPairSearch ?? true) : false,
      },
    }));
    markDirty();
  }

  // Shared toolbar control height so every single button/tab/select aligns perfectly.
  const ctrlBase =
    "inline-flex h-9 items-center justify-center border-2 border-line px-3 text-xs font-semibold whitespace-nowrap transition-colors";

  return (
    <div className="space-y-5">
      {/* Simple, Ruler-Aligned Sticky Toolbar */}
      <div className="sticky top-[62px] z-20 border-2 border-line bg-panel px-3 py-2.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Left: Back + 3 Clear Tabs + Explicit Split Preview Toggle */}
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/forms" className={`${ctrlBase} bg-surface text-ink hover:bg-sky/30`}>
              ← Forms
            </Link>

            <div className="inline-flex h-9 border-2 border-line bg-surface" role="tablist" aria-label="Form builder">
              {(
                [
                  ["questions", "Questions"],
                  ["settings", "Settings"],
                  ["preview", "Preview"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                  className={`inline-flex h-full items-center px-3.5 text-xs font-semibold transition-colors ${
                    tab === id ? "bg-navy text-paper" : "text-ink hover:bg-sky/35"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === "questions" && (
              <button
                type="button"
                onClick={() => setSplitPreview((v) => !v)}
                aria-pressed={splitPreview}
                title="Show a live student preview side-by-side while editing"
                className={`${ctrlBase} hidden gap-1.5 lg:inline-flex ${
                  splitPreview
                    ? "border-acm bg-acm text-white"
                    : "bg-surface text-ink hover:bg-sky/30"
                }`}
              >
                <span aria-hidden>{splitPreview ? "●" : "◫"}</span>
                <span>{splitPreview ? "Split preview: ON" : "Split preview"}</span>
              </button>
            )}
          </div>

          {/* Right: Templates + Status + Save + Publish + More */}
          <div className="flex flex-wrap items-center gap-2">
            {tab === "questions" && (
              <button
                type="button"
                onClick={() => setShowTemplates((v) => !v)}
                className={`${ctrlBase} ${showTemplates ? "bg-sky/50 text-title" : "bg-surface text-ink hover:bg-sky/30"}`}
              >
                Templates
              </button>
            )}

            <select
              aria-label="Form status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as FormStatus);
                markDirty();
              }}
              className="h-9 border-2 border-line bg-surface px-2.5 text-xs font-semibold text-ink focus:border-acm focus:outline-none"
            >
              <option value="draft">Draft</option>
              <option value="open">Open</option>
              <option value="closed">Closed</option>
            </select>

            <button
              type="button"
              onClick={() => {
                if (pending) return;
                if (status !== savedStatus) {
                  setMessage(null);
                  if (!validateNumericCaps()) return;
                  const copy = confirmFormStatus({
                    formTitle: title.trim() || "Untitled form",
                    next: status,
                    autoCreateTeamsOnClose,
                  });
                  setPendingConfirm({
                    ...copy,
                    onConfirm: () => handleSave(),
                  });
                  return;
                }
                handleSave();
              }}
              disabled={pending}
              className={`${ctrlBase} bg-acm text-white hover:bg-acm-dark disabled:opacity-60`}
            >
              {pending ? "Saving…" : dirty ? "Save *" : "Save"}
            </button>

            {status === "draft" && (
              <button
                type="button"
                onClick={() => {
                  if (pending) return;
                  setMessage(null);
                  if (!validateNumericCaps()) return;
                  const copy = confirmFormStatus({
                    formTitle: title.trim() || "Untitled form",
                    next: "open",
                  });
                  setPendingConfirm({
                    ...copy,
                    onConfirm: () => handleSave("open"),
                  });
                }}
                disabled={pending}
                className={`${ctrlBase} bg-phosphor text-navy hover:bg-phosphor/85 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber disabled:opacity-60`}
              >
                Publish
              </button>
            )}

            {formId && savedSlug && savedStatus !== "draft" && (
              <CopyShareButton
                path={`/forms/${savedSlug}`}
                label="Share"
                className={`${ctrlBase} focus:outline-none focus-visible:ring-2 focus-visible:ring-amber ${
                  savedStatus === "open"
                    ? "bg-phosphor text-navy hover:bg-phosphor/85"
                    : "bg-surface text-ink hover:bg-sky/30"
                }`}
              />
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                aria-expanded={moreOpen}
                aria-label="More actions"
                className={`${ctrlBase} w-9 bg-surface px-0 text-ink hover:bg-sky/30`}
              >
                ⋯
              </button>
              {moreOpen && (
                <div
                  className="absolute right-0 mt-1.5 w-52 border-2 border-line bg-surface py-1 shadow-[3px_3px_0_0_var(--color-shadow)]"
                  onMouseLeave={() => setMoreOpen(false)}
                >
                  <button
                    type="button"
                    onClick={handleSaveAsTemplate}
                    className="block w-full px-3.5 py-2 text-left text-xs font-semibold text-ink hover:bg-sky/35"
                  >
                    ★ Save as reusable template
                  </button>
                  {formId && savedSlug && (
                    <>
                      <Link
                        href={`/forms/${savedSlug}`}
                        target="_blank"
                        onClick={() => setMoreOpen(false)}
                        className="block px-3.5 py-2 text-xs font-semibold text-ink hover:bg-sky/35"
                      >
                        ↗ Open live form
                      </Link>
                      <Link
                        href={`/forms/${savedSlug}/responses`}
                        onClick={() => setMoreOpen(false)}
                        className="block px-3.5 py-2 text-xs font-semibold text-ink hover:bg-sky/35"
                      >
                        ▤ Responses ({responseCount})
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {message && (
          <p
            role="status"
            className={`mt-2 border-t border-ink/15 pt-2 text-xs font-semibold ${
              message.kind === "ok" ? "text-acm-dark" : "text-signal"
            }`}
          >
            {message.kind === "ok" ? "✔ " : "▲ "}
            {message.text}
          </p>
        )}
      </div>

      {/* Collapsible Templates Drawer */}
      {showTemplates && tab === "questions" && (
        <div className="window">
          <div className="window-bar justify-between">
            <span>CHOOSE A TEMPLATE</span>
            <button type="button" onClick={() => setShowTemplates(false)} className="font-sans text-xs font-semibold underline">
              Hide
            </button>
          </div>
          <div className="space-y-4 p-4">
            {savedTemplates.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink/70">Saved club templates</p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {savedTemplates.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => applyTemplate(tpl.id)}
                      className={`border-2 p-3 text-left transition-colors ${
                        activeTemplate === tpl.id
                          ? "border-acm bg-sky/35"
                          : "border-line bg-surface hover:border-acm"
                      }`}
                    >
                      <span className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold uppercase ${FORM_CATEGORIES[tpl.category].badge}`}>
                        {FORM_CATEGORIES[tpl.category].label}
                      </span>
                      <p className="mt-1.5 text-sm font-semibold text-title">{tpl.name}</p>
                      {tpl.blurb && <p className="mt-0.5 line-clamp-2 text-xs text-ink/70">{tpl.blurb}</p>}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              {savedTemplates.length > 0 && (
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink/70">Built-in starters</p>
              )}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {FORM_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl.id)}
                    className={`border-2 p-3 text-left transition-colors ${
                      activeTemplate === tpl.id
                        ? "border-acm bg-sky/35"
                        : "border-line bg-surface hover:border-acm"
                    }`}
                  >
                    <span className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold uppercase ${FORM_CATEGORIES[tpl.category].badge}`}>
                      {FORM_CATEGORIES[tpl.category].label}
                    </span>
                    <p className="mt-1.5 text-sm font-semibold text-title">{tpl.name}</p>
                    <p className="mt-0.5 text-xs text-ink/70">{tpl.blurb}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Flow Warnings */}
      {flowIssues.length > 0 && (
        <div role="alert" className="border-2 border-signal bg-signal/10 px-4 py-3 text-xs text-signal">
          <p className="font-semibold">Fix these flow issues before saving:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {flowIssues.map((issue, i) => (
              <li key={i}>{issue}</li>
            ))}
          </ul>
        </div>
      )}

      {/* FULL PREVIEW TAB */}
      {tab === "preview" && (
        <div className="space-y-3">
          <p className="text-center text-xs text-ink/70">
            Interactive student preview — shows dynamic event details, deadline, and auto-fill with a sample PSUT student. Nothing is saved.
          </p>
          <FormRunner
            key={`preview-${closesAt}-${JSON.stringify(schema.eventDetails ?? null)}`}
            slug={effectiveSlug}
            title={title || "Untitled form"}
            description={description}
            category={category}
            schema={schema}
            confirmationMessage={confirmationMessage}
            closesAt={closesAt || null}
            viewer={{ name: "Mohammad Ahmad", email: "moh20241012@std.psut.edu.jo", handle: "pxl_coder" }}
            preview
          />
        </div>
      )}

      {/* SETTINGS TAB */}
      {tab === "settings" && (
        <div className="mx-auto max-w-2xl">
          <div className="window">
            <div className="window-bar">
              <span>FORM SETTINGS</span>
            </div>
            <div className="space-y-5 p-5 sm:p-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="form-category" className="label block">
                    Category
                  </label>
                  <select
                    id="form-category"
                    value={category}
                    onChange={(e) => {
                      setCategory(e.target.value as FormCategory);
                      markDirty();
                    }}
                    className="mt-1 h-10 w-full border-2 border-control bg-surface px-3 text-sm text-ink focus:border-acm focus:outline-none"
                  >
                    {Object.entries(FORM_CATEGORIES).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="form-slug" className="label block">
                    Share link slug
                  </label>
                  <input
                    id="form-slug"
                    type="text"
                    value={slug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"));
                      markDirty();
                    }}
                    placeholder={slugifyFormTitle(title) || "event-registration"}
                    className="mt-1 h-10 w-full border-2 border-control bg-surface px-3 text-sm text-ink focus:border-acm focus:outline-none"
                  />
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 break-all text-xs text-ink/70">
                    <span>
                      Link:{" "}
                      <code className="bg-panel px-1.5 py-0.5 text-ink">
                        {appOrigin
                          ? `${appOrigin.replace(/\/$/, "")}/forms/${formId && !slugTouched && savedSlug ? savedSlug : effectiveSlug}`
                          : `/forms/${formId && !slugTouched && savedSlug ? savedSlug : effectiveSlug}`}
                      </code>
                    </span>
                    {!formId ? (
                      <span className="text-[11px] font-semibold text-amber">Save &amp; publish to activate</span>
                    ) : slugTouched && effectiveSlug !== savedSlug ? (
                      <span className="text-[11px] font-semibold text-amber">Click Save to update link</span>
                    ) : savedStatus === "draft" ? (
                      <span className="text-[11px] font-semibold text-amber">Draft — publish so students can open</span>
                    ) : savedSlug ? (
                      <CopyShareButton path={`/forms/${savedSlug}`} label="COPY" className="chip !py-0.5 text-[11px]" />
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="space-y-2 border-t border-ink/15 pt-4">
                <p className="label">Who can submit?</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label
                    className={`flex cursor-pointer items-start gap-3 border-2 p-3 text-xs ${
                      access === "signed_in" ? "border-acm bg-sky/30" : "border-ink/20 bg-surface"
                    }`}
                  >
                    <input
                      type="radio"
                      name="access"
                      checked={access === "signed_in"}
                      onChange={() => {
                        setAccess("signed_in");
                        markDirty();
                      }}
                      className="mt-0.5 accent-[var(--color-acm)]"
                    />
                    <span>
                      <strong className="block text-sm text-title">PSUT Arena accounts only</strong>
                      <span className="text-ink/75">Requires login, records name & email, 1 response per student.</span>
                    </span>
                  </label>
                  <label
                    className={`flex cursor-pointer items-start gap-3 border-2 p-3 text-xs ${
                      access === "public" ? "border-acm bg-sky/30" : "border-ink/20 bg-surface"
                    }`}
                  >
                    <input
                      type="radio"
                      name="access"
                      checked={access === "public"}
                      onChange={() => {
                        setAccess("public");
                        markDirty();
                      }}
                      className="mt-0.5 accent-[var(--color-acm)]"
                    />
                    <span>
                      <strong className="block text-sm text-title">Anyone with the link</strong>
                      <span className="text-ink/75">Public — great for non-ACM students or guests.</span>
                    </span>
                  </label>
                </div>
              </div>

              <div className="space-y-2.5 border-t border-ink/15 pt-4">
                <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={listed}
                    onChange={(e) => {
                      setListed(e.target.checked);
                      markDirty();
                    }}
                    className="h-4 w-4 accent-[var(--color-acm)]"
                  />
                  <span>List this form on /forms when open</span>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={schema.showBanner !== false}
                    onChange={(e) => {
                      setSchema((s) => ({ ...s, showBanner: e.target.checked }));
                      markDirty();
                    }}
                    className="mt-0.5 h-4 w-4 accent-[var(--color-acm)]"
                  />
                  <span>
                    Show site-wide banner while open
                    <span className="block text-xs text-ink/65">
                      Displays a dismissible banner at the top of Arena (shifts to amber/red as the deadline nears) until the student submits.
                    </span>
                  </span>
                </label>

                {schema.showBanner !== false && (
                  <div className="ml-6 space-y-1 border-l-2 border-acm/40 pl-3">
                    <label htmlFor="form-banner-note" className="block text-xs font-semibold text-title">
                      Banner highlight note (optional)
                    </label>
                    <input
                      id="form-banner-note"
                      type="text"
                      value={schema.bannerNote ?? ""}
                      onChange={(e) => {
                        setSchema((prev) => ({ ...prev, bannerNote: e.target.value || undefined }));
                        markDirty();
                      }}
                      placeholder="e.g. Win prizes & pizza — open to all PSUT students!"
                      maxLength={160}
                      className="h-9 w-full border-2 border-control bg-surface px-2.5 text-xs text-ink focus:border-acm focus:outline-none"
                    />
                    <p className="text-[11px] text-ink/65">
                      Defaults to your event date/time + first line of the form description.
                    </p>
                  </div>
                )}

                <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={allowMultiple}
                    onChange={(e) => {
                      setAllowMultiple(e.target.checked);
                      markDirty();
                    }}
                    className="h-4 w-4 accent-[var(--color-acm)]"
                  />
                  <span>Allow signed-in students to submit more than once</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={schema.allowEdit !== false}
                    onChange={(e) => {
                      setSchema((prev) => ({ ...prev, allowEdit: e.target.checked }));
                      markDirty();
                    }}
                    className="h-4 w-4 accent-[var(--color-acm)]"
                  />
                  <span>Allow signed-in students to edit their response while the form is open</span>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(schema.teamFinder?.enabled)}
                    onChange={(e) => {
                      setSchema((prev) => ({
                        ...prev,
                        teamFinder: {
                          ...prev.teamFinder,
                          enabled: e.target.checked,
                          teamSize: prev.teamFinder?.teamSize ?? 3,
                          allowedSizes: prev.teamFinder?.allowedSizes ?? [2, 3],
                          allowSoloSearch: prev.teamFinder?.allowSoloSearch ?? true,
                          allowPairSearch: prev.teamFinder?.allowPairSearch ?? true,
                          autoSuggest: prev.teamFinder?.autoSuggest ?? true,
                          pairingMode: prev.teamFinder?.pairingMode ?? "similar",
                        },
                      }));
                      markDirty();
                    }}
                    className="mt-0.5 h-4 w-4 accent-[var(--color-acm)]"
                  />
                  <span>
                    <strong>🤝 Contest Team Rules &amp; Team Finder</strong>
                    <span className="block text-xs text-ink/70">
                      Set which team sizes are allowed (e.g. teams of 2 or 3 only, no solo) and let students search for teammates after submitting.
                    </span>
                  </span>
                </label>

                {schema.teamFinder?.enabled && (
                  <div className="ml-6 space-y-3.5 border-l-2 border-acm/40 bg-panel/50 p-3.5 text-xs">
                    {/* 1. Allowed Team Sizes */}
                    <div className="space-y-1.5">
                      <p className="font-semibold text-title">1. Allowed team sizes to compete</p>
                      <div className="flex flex-wrap gap-2">
                        {(
                          [
                            [1, "Solo (1)"],
                            [2, "Pair (2)"],
                            [3, "Trio (3)"],
                          ] as [AllowedTeamSize, string][]
                        ).map(([size, label]) => {
                          const active = teamPolicy.allowedSizes.includes(size);
                          return (
                            <button
                              key={size}
                              type="button"
                              aria-pressed={active}
                              onClick={() => toggleAllowedTeamSize(size)}
                              className={`inline-flex items-center gap-1.5 border-2 px-3 py-1.5 font-semibold transition-colors ${
                                active
                                  ? "border-acm bg-sky/45 text-title"
                                  : "border-ink/20 bg-surface text-ink/60 hover:border-acm hover:text-ink"
                              }`}
                            >
                              <span aria-hidden>{active ? "✔" : "+"}</span>
                              <span>{label}</span>
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-[11px] font-medium text-acm-dark">{teamPolicy.summary}</p>
                    </div>

                    {/* 2. Who can search for teammates */}
                    {teamPolicy.maxTeamSize >= 2 && (
                      <div className="space-y-1.5 border-t border-ink/10 pt-2.5">
                        <p className="font-semibold text-title">2. Who can use Team Finder to look for teammates?</p>
                        <div className="space-y-1.5">
                          <label className="flex cursor-pointer items-start gap-2">
                            <input
                              type="checkbox"
                              checked={teamPolicy.allowSoloSearch}
                              onChange={(e) => {
                                setSchema((prev) => ({
                                  ...prev,
                                  teamFinder: { ...prev.teamFinder, enabled: true, allowSoloSearch: e.target.checked },
                                }));
                                markDirty();
                              }}
                              className="mt-0.5 h-3.5 w-3.5 accent-[var(--color-acm)]"
                            />
                            <span>
                              <strong>Solo students looking for a team</strong>
                              <span className="block text-[11px] text-ink/65">
                                {teamPolicy.soloAllowedToCompete
                                  ? "Lets solo students opt in to find teammates."
                                  : "Uncheck this to disallow solo registrations completely."}
                              </span>
                            </span>
                          </label>

                          {teamPolicy.trioAllowedToCompete && (
                            <label className="flex cursor-pointer items-start gap-2">
                              <input
                                type="checkbox"
                                checked={teamPolicy.allowPairSearch}
                                onChange={(e) => {
                                  setSchema((prev) => ({
                                    ...prev,
                                    teamFinder: {
                                      ...prev.teamFinder,
                                      enabled: true,
                                      allowPairSearch: e.target.checked,
                                      allowPairs: e.target.checked,
                                    },
                                  }));
                                  markDirty();
                                }}
                                className="mt-0.5 h-3.5 w-3.5 accent-[var(--color-acm)]"
                              />
                              <span>
                                <strong>Pairs (2) looking for a 3rd teammate</strong>
                                <span className="block text-[11px] text-ink/65">
                                  {teamPolicy.pairAllowedToCompete
                                    ? "Pairs can either compete as 2 or opt in to find a 3rd."
                                    : "Pairs can register while searching for their 3rd member."}
                                </span>
                              </span>
                            </label>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 3. Pairing Suggestions */}
                    {(teamPolicy.allowSoloSearch || teamPolicy.allowPairSearch) && (
                      <div className="space-y-2 border-t border-ink/10 pt-2.5">
                        <label className="flex cursor-pointer items-center gap-2 font-semibold text-title">
                          <input
                            type="checkbox"
                            checked={schema.teamFinder.autoSuggest !== false}
                            onChange={(e) => {
                              setSchema((prev) => ({
                                ...prev,
                                teamFinder: { ...prev.teamFinder, enabled: true, autoSuggest: e.target.checked },
                              }));
                              markDirty();
                            }}
                            className="h-3.5 w-3.5 accent-[var(--color-acm)]"
                          />
                          <span>3. Show auto-suggested team pairings</span>
                        </label>
                        {schema.teamFinder.autoSuggest !== false && (
                          <select
                            aria-label="Suggested pairing style"
                            value={schema.teamFinder.pairingMode ?? "similar"}
                            onChange={(e) => {
                              setSchema((prev) => ({
                                ...prev,
                                teamFinder: {
                                  ...prev.teamFinder,
                                  enabled: true,
                                  pairingMode: e.target.value as "similar" | "balanced",
                                },
                              }));
                              markDirty();
                            }}
                            className="h-9 w-full max-w-xs border-2 border-control bg-surface px-2.5 text-xs text-ink focus:border-acm focus:outline-none"
                          >
                            <option value="similar">Similar CF rating (close skill)</option>
                            <option value="balanced">Balanced mix (high + low rating)</option>
                          </select>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={notifyMembers}
                    onChange={(e) => setNotifyMembers(e.target.checked)}
                    className="h-4 w-4 accent-[var(--color-acm)]"
                  />
                  <span>Notify all members when saved as Open</span>
                </label>

                {notifyMembers && (
                  <label className="ml-6 flex cursor-pointer items-start gap-2.5 text-sm">
                    <input
                      type="checkbox"
                      checked={forceEmail}
                      onChange={(e) => setForceEmail(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[var(--color-acm)]"
                    />
                    <span>
                      <strong>Force send Email</strong> (in addition to Discord DM)
                      <span className="block text-xs text-ink/70">
                        Sends an email to everyone even if Discord DM is linked and working.
                      </span>
                    </span>
                  </label>
                )}
              </div>

              <div className="space-y-4 border-t border-ink/15 pt-4">
                <div>
                  <label htmlFor="form-closes" className="label mb-1.5 block">
                    Auto-close deadline (Amman time)
                  </label>
                  <DateTimeField
                    id="form-closes"
                    value={closesAt}
                    onChange={(v) => {
                      setClosesAt(v);
                      if (v && !nudgeTouched) setNudgeEnabled(true);
                      if (!v) setNudgeEnabled(false);
                      markDirty();
                    }}
                    includeTime
                    presetMode="deadline"
                  />
                  <p className="mt-1.5 text-xs text-ink/70">
                    Shown prominently to students with a live countdown on the form and directory.
                  </p>
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 border-2 border-line/25 bg-panel p-3.5 text-sm">
                  <input
                    type="checkbox"
                    checked={autoCreateTeamsOnClose}
                    onChange={(e) => {
                      setAutoCreateTeamsOnClose(e.target.checked);
                      markDirty();
                    }}
                    className="mt-0.5 h-4 w-4 accent-[var(--color-acm)]"
                  />
                  <span>
                    <strong className="text-title">Auto-create Arena Teams on close</strong>
                    <span className="block text-xs text-ink/75">
                      When this form closes (manually or at the deadline), automatically create{" "}
                      <code className="font-mono">/teams</code> rosters for multi-member responses (2+ members) and
                      locked Connect teams. Solo responses are skipped; non-Arena teammates appear as external entries
                      and auto-link when they sign in.
                    </span>
                  </span>
                </label>

                {closesAt && (
                  <div className="space-y-3 border-2 border-line/25 bg-panel p-3.5">
                    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        checked={nudgeEnabled}
                        onChange={(e) => {
                          setNudgeTouched(true);
                          setNudgeEnabled(e.target.checked);
                          markDirty();
                        }}
                        className="mt-0.5 h-4 w-4 accent-[var(--color-acm)]"
                      />
                      <span>
                        <strong className="text-title">Smart deadline nudges</strong>
                        <span className="block text-xs text-ink/75">
                          Automatically nudges Arena members who haven&apos;t submitted yet as the deadline approaches
                          (stops once closed or full).
                        </span>
                      </span>
                    </label>

                    {nudgeEnabled && (
                      <div className="ml-6 grid gap-3 sm:grid-cols-2">
                        <div>
                          <label htmlFor="form-nudge-hours" className="block text-xs font-semibold text-ink/80">
                            Start nudging
                          </label>
                          <select
                            id="form-nudge-hours"
                            value={nudgeHoursBefore}
                            onChange={(e) => {
                              setNudgeHoursBefore(Number(e.target.value));
                              markDirty();
                            }}
                            className="mt-1 h-9 w-full border-2 border-control bg-surface px-2.5 text-xs text-ink focus:border-acm focus:outline-none"
                          >
                            <option value={12}>12 hours before deadline</option>
                            <option value={24}>24 hours before deadline</option>
                            <option value={48}>48 hours before deadline</option>
                            <option value={72}>72 hours before deadline</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="form-nudge-note" className="block text-xs font-semibold text-ink/80">
                            Optional nudge note
                          </label>
                          <input
                            id="form-nudge-note"
                            type="text"
                            value={nudgeNote}
                            onChange={(e) => {
                              setNudgeNote(e.target.value);
                              markDirty();
                            }}
                            placeholder="e.g. Limited seats — register now!"
                            maxLength={300}
                            className="mt-1 h-9 w-full border-2 border-control bg-surface px-2.5 text-xs text-ink focus:border-acm focus:outline-none"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-3">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="form-max" className="label block">
                        Maximum responses / teams
                      </label>
                      <input
                        id="form-max"
                        type="number"
                        min={1}
                        max={100000}
                        value={maxResponses}
                        onChange={(e) => {
                          setMaxResponses(e.target.value);
                          markDirty();
                        }}
                        placeholder="Unlimited"
                        className="mt-1 h-10 w-full max-w-48 border-2 border-control bg-surface px-3 text-sm text-ink focus:border-acm focus:outline-none"
                      />
                      <p className="mt-1 text-[11px] text-ink/65">
                        Caps total submissions (e.g. 30 teams).
                      </p>
                    </div>

                    <div>
                      <label htmlFor="form-max-users" className="label block">
                        Maximum participants / students
                      </label>
                      <input
                        id="form-max-users"
                        type="number"
                        min={1}
                        max={100000}
                        value={maxUsers}
                        onChange={(e) => {
                          setMaxUsers(e.target.value);
                          markDirty();
                        }}
                        placeholder="Unlimited"
                        className="mt-1 h-10 w-full max-w-48 border-2 border-control bg-surface px-3 text-sm text-ink focus:border-acm focus:outline-none"
                      />
                      <p className="mt-1 text-[11px] text-ink/65">
                        Caps total people across all responses (counts teammates too).
                      </p>
                    </div>
                  </div>

                  {(maxResponses.trim() !== "" || maxUsers.trim() !== "") && (
                    <p className="text-[11px] text-ink/70">
                      Whichever limit is reached first automatically closes the form (and reopens if a response is deleted).
                      Admins, the form creator, and committee are notified on both transitions.
                    </p>
                  )}

                  {maxUsers.trim() !== "" && (
                    <div className="space-y-2 border-2 border-line/25 bg-panel/60 p-3">
                      <p className="font-pixel text-[8px] text-title">WHEN FEW PARTICIPANT SPOTS REMAIN</p>
                      <div className="space-y-1.5">
                        <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                          <input
                            type="radio"
                            name="user-cap-mode"
                            checked={!allowUserCapOverflow}
                            onChange={() => {
                              setAllowUserCapOverflow(false);
                              markDirty();
                            }}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-acm"
                          />
                          <span>
                            <strong>Strict fit (recommended)</strong> — reject a team if it would exceed the remaining
                            participant spots (e.g. 2 spots left blocks a team of 3, while a solo or pair can still register).
                          </span>
                        </label>
                        <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                          <input
                            type="radio"
                            name="user-cap-mode"
                            checked={allowUserCapOverflow}
                            onChange={() => {
                              setAllowUserCapOverflow(true);
                              markDirty();
                            }}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-acm"
                          />
                          <span>
                            <strong>Allow last team to overflow</strong> — keep accepting while under the cap, even if the
                            final team pushes total participants slightly over, then close immediately.
                          </span>
                        </label>
                      </div>
                    </div>
                  )}

                  {(maxResponses.trim() !== "" || maxUsers.trim() !== "") && (
                    <div className="space-y-2 border-2 border-line/25 bg-panel/60 p-3">
                      <p className="font-pixel text-[8px] text-title">WHEN ATTENDANCE IS DECLINED</p>
                      <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                        <input
                          type="checkbox"
                          checked={Boolean(schema.reopenOnDecline)}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setSchema((prev) => ({ ...prev, reopenOnDecline: checked }));
                            markDirty();
                          }}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-acm"
                        />
                        <span>
                          <strong>Free up spots &amp; reopen form when attendance is declined</strong> — declined
                          respondents or teams (and individual teammates who mark themselves out) release their capacity
                          spots. If the form was full and is still open before its deadline, it automatically reopens and
                          notifies organizers.
                          <span className="mt-0.5 block text-[11px] text-ink/65">
                            Declined entries are always excluded from active counts, exports, and team sync regardless of
                            this setting.
                          </span>
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              </div>

              <div className="border-t border-ink/15 pt-4">
                <label htmlFor="form-confirm" className="label block">
                  Confirmation message
                </label>
                <textarea
                  id="form-confirm"
                  rows={3}
                  value={confirmationMessage}
                  onChange={(e) => {
                    setConfirmationMessage(e.target.value);
                    markDirty();
                  }}
                  placeholder="Thanks! Your response has been recorded."
                  className="field mt-1"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* QUESTIONS TAB (Single Column OR Split Preview) */}
      {tab === "questions" && (
        <div className={showSplit ? "grid items-start gap-6 lg:grid-cols-2" : "mx-auto max-w-3xl"}>
          {/* Editor Column */}
          <div className="space-y-4">
            {/* Title, Description & Dynamic Event Details Card */}
            <div className="border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">
              <div className="h-2.5 w-full border-b-2 border-line bg-acm" />
              <div className="space-y-3 p-5">
                <input
                  id="builder-title"
                  aria-label="Form title"
                  type="text"
                  value={title}
                  onChange={(e) => {
                    const v = e.target.value;
                    setTitle(v);
                    if (!slugTouched) setSlug(slugifyFormTitle(v));
                    markDirty();
                  }}
                  placeholder="Form title (e.g. Cook the Code Registration)"
                  className="w-full border-b-2 border-ink/15 bg-transparent pb-1.5 font-pixel text-sm text-title placeholder:text-ink/35 focus:border-acm focus:outline-none sm:text-base"
                  maxLength={140}
                />
                <textarea
                  id="builder-desc"
                  aria-label="Form description"
                  rows={2}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    markDirty();
                  }}
                  placeholder="Instructions, requirements, or details for students..."
                  className="w-full resize-y border-b border-ink/15 bg-transparent pb-1 text-sm text-ink placeholder:text-ink/40 focus:border-acm focus:outline-none"
                  maxLength={4000}
                />

                {/* Dynamic Event Date, Time & Location Toggle */}
                <div className="border-t border-ink/10 pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-title">
                      <input
                        type="checkbox"
                        checked={eventDetails.enabled}
                        onChange={(e) =>
                          updateEventDetails((prev) => ({
                            ...prev,
                            enabled: e.target.checked,
                            showTime: prev.showTime ?? true,
                          }))
                        }
                        className="h-4 w-4 accent-[var(--color-acm)]"
                      />
                      <span>📅 Dynamic Event Date, Time &amp; Location</span>
                    </label>
                    {closesAt && (
                      <button
                        type="button"
                        onClick={() => setTab("settings")}
                        className="bg-panel px-2 py-0.5 text-[11px] font-semibold text-ink/80 hover:bg-sky/35"
                        title="Edit deadline in Settings"
                      >
                        ⏳ Deadline set
                      </button>
                    )}
                  </div>

                  {eventDetails.enabled && (
                    <div className="mt-3 space-y-3 border-2 border-line/25 bg-panel p-3.5 text-xs">
                      {/* Format Mode + TBD row */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-ink/80">Format:</span>
                          {(Object.entries(EVENT_MODES) as [EventMode, { label: string }][]).map(([k, meta]) => (
                            <button
                              key={k}
                              type="button"
                              onClick={() =>
                                updateEventDetails((prev) => ({
                                  ...prev,
                                  mode: prev.mode === k ? undefined : k,
                                }))
                              }
                              className={`border px-2 py-0.5 text-[11px] font-semibold ${
                                eventDetails.mode === k
                                  ? "border-acm bg-sky/45 text-title"
                                  : "border-ink/25 bg-surface text-ink/80 hover:border-acm"
                              }`}
                            >
                              {meta.label}
                            </button>
                          ))}
                        </div>
                        <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-ink/80">
                          <input
                            type="checkbox"
                            checked={Boolean(eventDetails.tbd)}
                            onChange={(e) =>
                              updateEventDetails((prev) => ({
                                ...prev,
                                tbd: e.target.checked || undefined,
                              }))
                            }
                            className="accent-[var(--color-acm)]"
                          />
                          <span>Date TBD</span>
                        </label>
                      </div>

                      {!eventDetails.tbd && (
                        <>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <span className="mb-1 block font-semibold text-ink/80">Starts</span>
                              <DateTimeField
                                id="event-starts-at"
                                value={eventDetails.startsAt ?? ""}
                                onChange={(v) => updateEventDetails((prev) => ({ ...prev, startsAt: v || undefined }))}
                                includeTime={eventDetails.showTime !== false}
                              />
                            </div>
                            <div>
                              <span className="mb-1 block font-semibold text-ink/80">Ends (optional)</span>
                              <DateTimeField
                                id="event-ends-at"
                                value={eventDetails.endsAt ?? ""}
                                onChange={(v) => updateEventDetails((prev) => ({ ...prev, endsAt: v || undefined }))}
                                includeTime={eventDetails.showTime !== false}
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="flex cursor-pointer items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={eventDetails.showTime !== false}
                                onChange={(e) =>
                                  updateEventDetails((prev) => ({
                                    ...prev,
                                    showTime: e.target.checked,
                                    startsAt: e.target.checked ? prev.startsAt : prev.startsAt?.slice(0, 10),
                                    endsAt: e.target.checked ? prev.endsAt : prev.endsAt?.slice(0, 10),
                                  }))
                                }
                                className="accent-[var(--color-acm)]"
                              />
                              <span>Show time</span>
                            </label>

                            {eventDetails.showTime !== false && eventDetails.startsAt?.includes("T") && (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-[11px] text-ink/65">Duration:</span>
                                {[
                                  [1, "+1h"],
                                  [2, "+2h"],
                                  [3, "+3h"],
                                  [5, "+5h (ICPC)"],
                                ].map(([hrs, label]) => (
                                  <button
                                    key={hrs}
                                    type="button"
                                    onClick={() => {
                                      const startD = new Date(`${eventDetails.startsAt}:00+03:00`);
                                      if (Number.isNaN(startD.getTime())) return;
                                      const endD = new Date(startD.getTime() + Number(hrs) * 3_600_000);
                                      const parts = new Intl.DateTimeFormat("en-CA", {
                                        timeZone: "Asia/Amman",
                                        year: "numeric",
                                        month: "2-digit",
                                        day: "2-digit",
                                        hour: "2-digit",
                                        minute: "2-digit",
                                        hour12: false,
                                      }).formatToParts(endD);
                                      const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
                                      const hh = get("hour") === "24" ? "00" : get("hour");
                                      updateEventDetails((prev) => ({
                                        ...prev,
                                        endsAt: `${get("year")}-${get("month")}-${get("day")}T${hh}:${get("minute")}`,
                                      }));
                                    }}
                                    className="border border-ink/25 bg-surface px-1.5 py-0.5 text-[11px] font-semibold text-ink hover:border-acm hover:bg-sky/30"
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </>
                      )}

                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <input
                          type="text"
                          aria-label="Event location"
                          value={eventDetails.location ?? ""}
                          onChange={(e) =>
                            updateEventDetails((prev) => ({ ...prev, location: e.target.value || undefined }))
                          }
                          placeholder="📍 Location (e.g. IT Building · Lab 204)"
                          maxLength={200}
                          className="h-9 w-full border-2 border-control bg-surface px-3 text-xs text-ink focus:border-acm focus:outline-none"
                        />
                        <input
                          type="url"
                          aria-label="Event link"
                          value={eventDetails.url ?? ""}
                          onChange={(e) =>
                            updateEventDetails((prev) => ({ ...prev, url: e.target.value || undefined }))
                          }
                          placeholder="🔗 Link (Discord, Zoom, or Codeforces URL)"
                          maxLength={300}
                          className="h-9 w-full border-2 border-control bg-surface px-3 text-xs text-ink focus:border-acm focus:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Sections */}
            {schema.sections.map((sec, secIdx) => (
              <div key={sec.id} className="space-y-3">
                {(schema.sections.length > 1 || sec.title || sec.description) && (
                  <div className="border-2 border-line bg-navy px-4 py-3 text-paper">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-pixel text-[8px] text-phosphor">
                        SECTION {secIdx + 1} OF {schema.sections.length}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {secIdx > 0 && (
                          <button
                            type="button"
                            onClick={() => moveSection(secIdx, -1)}
                            className="inline-flex h-7 w-7 items-center justify-center border border-paper/40 text-xs text-paper hover:border-phosphor"
                            title="Move section up"
                          >
                            ↑
                          </button>
                        )}
                        {secIdx < schema.sections.length - 1 && (
                          <button
                            type="button"
                            onClick={() => moveSection(secIdx, 1)}
                            className="inline-flex h-7 w-7 items-center justify-center border border-paper/40 text-xs text-paper hover:border-phosphor"
                            title="Move section down"
                          >
                            ↓
                          </button>
                        )}
                        {schema.sections.length > 1 && (
                          <button
                            type="button"
                            onClick={() => deleteSection(secIdx)}
                            className="inline-flex h-7 items-center border border-signal px-2 text-xs text-signal hover:bg-signal hover:text-white"
                            title="Delete section"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
                      <input
                        type="text"
                        value={sec.title}
                        onChange={(e) => updateSection(secIdx, (s) => ({ ...s, title: e.target.value }))}
                        placeholder={secIdx === 0 ? "Section title (optional)" : "Section title (e.g. Team Members)"}
                        className="h-9 w-full border-b border-paper/35 bg-transparent text-sm font-semibold text-paper placeholder:text-glow/45 focus:border-phosphor focus:outline-none"
                      />
                      <input
                        type="text"
                        value={sec.description ?? ""}
                        onChange={(e) =>
                          updateSection(secIdx, (s) => ({ ...s, description: e.target.value || undefined }))
                        }
                        placeholder="Section description (optional)"
                        className="h-9 w-full border-b border-paper/35 bg-transparent text-xs text-glow placeholder:text-glow/45 focus:border-phosphor focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {/* Question Cards & Field Blocks */}
                <div className="space-y-3">
                  {(() => {
                    const items = groupSectionItems(sec);
                    return items.map((item, itemIdx) =>
                      item.kind === "question" ? (
                        <QuestionEditorCard
                          key={item.question.id}
                          question={item.question}
                          qIdx={item.qIdx}
                          totalInSection={sec.questions.length}
                          isActive={activeQuestionId === item.question.id}
                          sections={schema.sections}
                          currentSectionId={sec.id}
                          allQuestionsList={allQs}
                          earlierQuestions={earlierQuestions(secIdx, item.qIdx)}
                          onFocus={() => setActiveQuestionId(item.question.id)}
                          onChange={(updater) => updateQuestion(secIdx, item.qIdx, updater)}
                          onMove={(dir) => moveQuestion(secIdx, item.qIdx, dir)}
                          onDuplicate={() => duplicateQuestion(secIdx, item.qIdx)}
                          onDelete={() => deleteQuestion(secIdx, item.qIdx)}
                          onDragStart={() => setDragInfo({ secIdx, qIdx: item.qIdx })}
                          onDragOver={(e) => {
                            if (dragInfo && dragInfo.secIdx === secIdx) e.preventDefault();
                          }}
                          onDrop={() => {
                            if (dragInfo && dragInfo.secIdx === secIdx) {
                              reorderQuestion(secIdx, dragInfo.qIdx, item.qIdx);
                            }
                            setDragInfo(null);
                          }}
                        />
                      ) : (
                        <div
                          key={item.block.id}
                          className="space-y-3 border-2 border-line bg-panel/70 p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-4"
                        >
                          {/* Block Header */}
                          <div className="space-y-2 border-b border-ink/15 pb-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="bg-acm/15 px-2 py-0.5 font-pixel text-[8px] text-title">
                                ▤ BLOCK · {item.questions.length} FIELD{item.questions.length === 1 ? "" : "S"}
                              </span>
                              <div className="flex flex-wrap items-center gap-1">
                                {itemIdx > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => moveBlock(secIdx, item.block.id, -1)}
                                    className="inline-flex h-7 w-7 items-center justify-center border border-ink/25 bg-surface text-xs text-ink hover:border-acm"
                                    title="Move block up"
                                  >
                                    ↑
                                  </button>
                                )}
                                {itemIdx < items.length - 1 && (
                                  <button
                                    type="button"
                                    onClick={() => moveBlock(secIdx, item.block.id, 1)}
                                    className="inline-flex h-7 w-7 items-center justify-center border border-ink/25 bg-surface text-xs text-ink hover:border-acm"
                                    title="Move block down"
                                  >
                                    ↓
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => duplicateBlock(secIdx, item.block.id)}
                                  className="inline-flex h-7 items-center border border-ink/25 bg-surface px-2 text-xs font-semibold text-ink hover:border-acm hover:bg-sky/30"
                                  title="Duplicate entire block with all fields"
                                >
                                  ⧉ Duplicate
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveBlockAsTemplate(secIdx, item.block.id)}
                                  disabled={pending}
                                  className="inline-flex h-7 items-center border border-ink/25 bg-surface px-2 text-xs font-semibold text-ink hover:border-acm hover:bg-sky/30 disabled:opacity-60"
                                  title="Save this block as a reusable template"
                                >
                                  ★ Save template
                                </button>
                                <button
                                  type="button"
                                  onClick={() => ungroupBlock(secIdx, item.block.id)}
                                  className="inline-flex h-7 items-center border border-ink/25 bg-surface px-2 text-xs text-ink/75 hover:border-line hover:text-ink"
                                  title="Keep fields as standalone questions"
                                >
                                  Ungroup
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteBlock(secIdx, item.block.id)}
                                  className="inline-flex h-7 w-7 items-center justify-center border border-signal/50 bg-surface text-xs text-signal hover:bg-signal hover:text-white"
                                  title="Delete block and its fields"
                                >
                                  ✕
                                </button>
                              </div>
                            </div>

                            <div className="grid gap-2 sm:grid-cols-2">
                              <input
                                type="text"
                                aria-label="Block title"
                                value={item.block.title}
                                onChange={(e) =>
                                  updateBlock(secIdx, item.block.id, (b) => ({ ...b, title: e.target.value }))
                                }
                                placeholder="Block title (e.g. Team Member 2)"
                                maxLength={160}
                                className="h-9 w-full border-2 border-control bg-surface px-2.5 text-sm font-semibold text-title focus:border-acm focus:outline-none"
                              />
                              <input
                                type="text"
                                aria-label="Block description"
                                value={item.block.description ?? ""}
                                onChange={(e) =>
                                  updateBlock(secIdx, item.block.id, (b) => ({
                                    ...b,
                                    description: e.target.value || undefined,
                                  }))
                                }
                                placeholder="Block note (optional)"
                                maxLength={600}
                                className="h-9 w-full border-2 border-ink/20 bg-surface px-2.5 text-xs text-ink focus:border-acm focus:outline-none"
                              />
                            </div>

                            {/* Block-level visibility condition */}
                            {(() => {
                              const firstQIdx = item.questions[0]?.qIdx ?? sec.questions.length;
                              const eligibleSources = earlierQuestions(secIdx, firstQIdx).filter(
                                (eq) => eq.blockId !== item.block.id,
                              );
                              const bRule = item.block.visibilityRule;
                              const srcQ = bRule ? allQs.find((eq) => eq.id === bRule.questionId) : undefined;
                              if (eligibleSources.length === 0 && !bRule) return null;
                              return (
                                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                                  <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-ink/80">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(bRule)}
                                      onChange={(e) => {
                                        if (!e.target.checked) {
                                          updateBlock(secIdx, item.block.id, (b) => ({ ...b, visibilityRule: undefined }));
                                        } else {
                                          const firstSrc = eligibleSources[0];
                                          if (!firstSrc) return;
                                          updateBlock(secIdx, item.block.id, (b) => ({
                                            ...b,
                                            visibilityRule: {
                                              questionId: firstSrc.id,
                                              operator: "equals",
                                              value: firstSrc.options?.[0]?.label ?? "",
                                            },
                                          }));
                                        }
                                      }}
                                      className="accent-[var(--color-acm)]"
                                    />
                                    <span>↳ Show block only if</span>
                                  </label>
                                  {bRule && (
                                    <>
                                      <select
                                        aria-label="Block condition question"
                                        value={bRule.questionId}
                                        onChange={(e) => {
                                          const nextSrc = allQs.find((eq) => eq.id === e.target.value);
                                          updateBlock(secIdx, item.block.id, (b) => ({
                                            ...b,
                                            visibilityRule: {
                                              questionId: e.target.value,
                                              operator: b.visibilityRule?.operator ?? "equals",
                                              value: nextSrc?.options?.[0]?.label ?? "",
                                            },
                                          }));
                                        }}
                                        className="h-8 border border-control bg-surface px-2 text-xs text-ink"
                                      >
                                        {eligibleSources.map((eq) => (
                                          <option key={eq.id} value={eq.id}>
                                            {eq.label || "Untitled"}
                                          </option>
                                        ))}
                                      </select>
                                      <select
                                        aria-label="Block condition operator"
                                        value={bRule.operator}
                                        onChange={(e) =>
                                          updateBlock(secIdx, item.block.id, (b) => ({
                                            ...b,
                                            visibilityRule: b.visibilityRule
                                              ? { ...b.visibilityRule, operator: e.target.value as VisibilityOperator }
                                              : undefined,
                                          }))
                                        }
                                        className="h-8 border border-control bg-surface px-2 text-xs text-ink"
                                      >
                                        <option value="equals">is</option>
                                        <option value="not_equals">is not</option>
                                        <option value="includes">contains</option>
                                      </select>
                                      {srcQ?.options?.length ? (
                                        <select
                                          aria-label="Block condition value"
                                          value={bRule.value}
                                          onChange={(e) =>
                                            updateBlock(secIdx, item.block.id, (b) => ({
                                              ...b,
                                              visibilityRule: b.visibilityRule
                                                ? { ...b.visibilityRule, value: e.target.value }
                                                : undefined,
                                            }))
                                          }
                                          className="h-8 border border-control bg-surface px-2 text-xs text-ink"
                                        >
                                          {srcQ.options.map((opt) => (
                                            <option key={opt.id} value={opt.label}>
                                              {opt.label}
                                            </option>
                                          ))}
                                        </select>
                                      ) : (
                                        <input
                                          type="text"
                                          value={bRule.value}
                                          onChange={(e) =>
                                            updateBlock(secIdx, item.block.id, (b) => ({
                                              ...b,
                                              visibilityRule: b.visibilityRule
                                                ? { ...b.visibilityRule, value: e.target.value }
                                                : undefined,
                                            }))
                                          }
                                          placeholder="Value..."
                                          className="h-8 w-36 border border-control bg-surface px-2 text-xs text-ink"
                                        />
                                      )}
                                    </>
                                  )}
                                </div>
                              );
                            })()}
                          </div>

                          {/* Questions inside block */}
                          <div className="space-y-2.5">
                            {item.questions.length === 0 ? (
                              <p className="py-2 text-center text-xs text-ink/60">No fields in this block yet.</p>
                            ) : (
                              item.questions.map(({ question: q, qIdx }) => (
                                <QuestionEditorCard
                                  key={q.id}
                                  question={q}
                                  qIdx={qIdx}
                                  totalInSection={sec.questions.length}
                                  isActive={activeQuestionId === q.id}
                                  sections={schema.sections}
                                  currentSectionId={sec.id}
                                  allQuestionsList={allQs}
                                  earlierQuestions={earlierQuestions(secIdx, qIdx)}
                                  onFocus={() => setActiveQuestionId(q.id)}
                                  onChange={(updater) => updateQuestion(secIdx, qIdx, updater)}
                                  onMove={(dir) => moveQuestion(secIdx, qIdx, dir)}
                                  onDuplicate={() => duplicateQuestion(secIdx, qIdx)}
                                  onDelete={() => deleteQuestion(secIdx, qIdx)}
                                  onDragStart={() => setDragInfo({ secIdx, qIdx })}
                                  onDragOver={(e) => {
                                    if (dragInfo && dragInfo.secIdx === secIdx) e.preventDefault();
                                  }}
                                  onDrop={() => {
                                    if (dragInfo && dragInfo.secIdx === secIdx) {
                                      reorderQuestion(secIdx, dragInfo.qIdx, qIdx);
                                    }
                                    setDragInfo(null);
                                  }}
                                />
                              ))
                            )}
                          </div>

                          <div className="pt-0.5">
                            <button
                              type="button"
                              onClick={() => addQuestionToBlock(secIdx, item.block.id)}
                              className="inline-flex h-8 items-center border-2 border-dashed border-ink/35 bg-surface px-3 text-xs font-semibold text-ink hover:border-acm hover:bg-sky/30"
                            >
                              + Add field to block
                            </button>
                          </div>
                        </div>
                      ),
                    );
                  })()}
                </div>

                {/* Simple Section Footer */}
                <div className="space-y-2.5 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => addQuestion(secIdx, "short_text")}
                        className="inline-flex h-9 items-center border-2 border-line bg-surface px-3.5 text-xs font-semibold text-ink hover:border-acm hover:bg-sky/30"
                      >
                        + Add question
                      </button>
                      <button
                        type="button"
                        onClick={() => setBlockPickerSecIdx((cur) => (cur === secIdx ? null : secIdx))}
                        className={`inline-flex h-9 items-center border-2 border-line px-3.5 text-xs font-semibold ${
                          blockPickerSecIdx === secIdx
                            ? "bg-sky/45 text-title"
                            : "bg-panel text-ink hover:border-acm hover:bg-sky/30"
                        }`}
                      >
                        + Add block
                      </button>
                      {secIdx === schema.sections.length - 1 && (
                        <button
                          type="button"
                          onClick={addSection}
                          className="inline-flex h-9 items-center border-2 border-dashed border-ink/35 bg-panel px-3.5 text-xs font-semibold text-ink/80 hover:border-line hover:text-ink"
                        >
                          + Add section
                        </button>
                      )}
                    </div>

                    {schema.sections.length > 1 && (
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-ink/70">After section {secIdx + 1}:</span>
                        <select
                          aria-label={`After section ${secIdx + 1}`}
                          value={branchToString(sec.afterAction)}
                          onChange={(e) =>
                            updateSection(secIdx, (s) => ({ ...s, afterAction: stringToBranch(e.target.value) }))
                          }
                          className="h-9 border-2 border-control bg-surface px-2.5 text-xs text-ink focus:border-acm focus:outline-none"
                        >
                          <option value="continue">
                            {secIdx + 1 < schema.sections.length ? `Continue to Section ${secIdx + 2}` : "Submit form"}
                          </option>
                          {schema.sections.map((targetSec, ti) =>
                            targetSec.id === sec.id ? null : (
                              <option key={targetSec.id} value={`goto:${targetSec.id}`}>
                                Go to Section {ti + 1}
                                {targetSec.title ? `: ${targetSec.title}` : ""}
                              </option>
                            ),
                          )}
                          <option value="submit">Submit form</option>
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Block Picker Drawer */}
                  {blockPickerSecIdx === secIdx && (
                    <div className="border-2 border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <span className="font-pixel text-[9px] text-title">INSERT A FIELD BLOCK</span>
                        <button
                          type="button"
                          onClick={() => setBlockPickerSecIdx(null)}
                          className="text-xs text-ink/65 underline hover:text-ink"
                        >
                          Close
                        </button>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {allBlockTemplates.map((bt) => (
                          <div
                            key={bt.id}
                            className="flex items-start justify-between gap-2 border-2 border-ink/20 bg-panel/60 p-2.5 transition-colors hover:border-acm"
                          >
                            <button
                              type="button"
                              onClick={() => insertBlockFromTemplate(secIdx, bt)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-semibold text-title">{bt.name}</span>
                                {bt.isCustom && (
                                  <span className="bg-amber/40 px-1 py-0.5 text-[9px] font-semibold text-ink">
                                    SAVED
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 text-[11px] text-ink/75">{bt.blurb}</p>
                            </button>
                            {bt.isCustom && (
                              <button
                                type="button"
                                onClick={() => handleDeleteBlockTemplate(bt.id, bt.name)}
                                className="shrink-0 px-1.5 py-0.5 text-[11px] text-ink/55 hover:text-signal"
                                title="Delete saved block template"
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Right Column: Live Split Preview */}
          {showSplit && (
            <aside className="sticky top-[124px] max-h-[calc(100vh-144px)] overflow-y-auto border-2 border-line bg-panel/75 p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
              <div className="mb-3 flex items-center justify-between border-b border-ink/15 pb-2">
                <span className="text-xs font-semibold text-title">Live student preview</span>
                <button
                  type="button"
                  onClick={() => setSplitPreview(false)}
                  className="text-xs text-ink/65 underline hover:text-ink"
                >
                  Close split
                </button>
              </div>
              <FormRunner
                key={`split-${closesAt}-${JSON.stringify(schema.eventDetails ?? null)}`}
                slug={effectiveSlug}
                title={title || "Untitled form"}
                description={description}
                category={category}
                schema={schema}
                confirmationMessage={confirmationMessage}
                closesAt={closesAt || null}
                viewer={{ name: "Mohammad Ahmad", email: "moh20241012@std.psut.edu.jo", handle: "pxl_coder" }}
                preview
                compact
              />
            </aside>
          )}
        </div>
      )}
      <PendingConfirmModal
        pending={pendingConfirm}
        onClear={() => setPendingConfirm(null)}
        confirmDisabled={pending}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Question Card: Clean & Ruler-Aligned
// ---------------------------------------------------------------------------

function QuestionEditorCard({
  question: q,
  qIdx,
  totalInSection,
  isActive,
  sections,
  currentSectionId,
  allQuestionsList,
  earlierQuestions,
  onFocus,
  onChange,
  onMove,
  onDuplicate,
  onDelete,
  onDragStart,
  onDragOver,
  onDrop,
}: {
  question: FormQuestion;
  qIdx: number;
  totalInSection: number;
  isActive: boolean;
  sections: FormSection[];
  currentSectionId: string;
  allQuestionsList: FormQuestion[];
  earlierQuestions: FormQuestion[];
  onFocus: () => void;
  onChange: (updater: (q: FormQuestion) => FormQuestion) => void;
  onMove: (dir: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDragStart: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: () => void;
}) {
  const typeMeta = QUESTION_TYPES[q.type];
  const [showDesc, setShowDesc] = useState(Boolean(q.description));
  const [showCondition, setShowCondition] = useState(Boolean(q.visibilityRule));

  const conditionSource = q.visibilityRule
    ? allQuestionsList.find((eq) => eq.id === q.visibilityRule!.questionId)
    : undefined;

  function handleTypeChange(nextType: QuestionType) {
    onChange((prev) => {
      const updated: FormQuestion = { ...prev, type: nextType };
      if (QUESTION_TYPES[nextType].hasOptions && (!updated.options || updated.options.length === 0)) {
        updated.options = [
          { id: makeId("opt"), label: "Option 1" },
          { id: makeId("opt"), label: "Option 2" },
        ];
      }
      if (!QUESTION_TYPES[nextType].hasOptions) {
        delete updated.options;
        delete updated.allowOther;
      }
      if (!QUESTION_TYPES[nextType].canBranch) {
        delete updated.branchByOption;
      }
      if (nextType === "linear_scale") {
        updated.min = prev.min ?? 1;
        updated.max = prev.max ?? 5;
      }
      if (nextType !== "date") {
        delete updated.includeTime;
      }
      return updated;
    });
  }

  function addOption() {
    onChange((prev) => ({
      ...prev,
      options: [
        ...(prev.options ?? []),
        { id: makeId("opt"), label: `Option ${(prev.options?.length ?? 0) + 1}` },
      ],
    }));
  }

  // ---- COMPACT UNFOCUSED CARD ----
  if (!isActive) {
    return (
      <div
        draggable
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onClick={onFocus}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onFocus();
          }
        }}
        className="group cursor-pointer border-2 border-ink/20 bg-surface px-4 py-3.5 transition-colors hover:border-acm"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-title">
              {q.label || <span className="italic text-ink/40">Untitled question</span>}
              {q.required && <span className="ml-1 text-signal">*</span>}
            </p>
            {q.description && <p className="mt-0.5 text-xs text-ink/65">{q.description}</p>}

            {q.prefill && q.prefill !== "none" && (
              <p className="mt-1.5 mr-1.5 inline-block bg-phosphor/35 px-2 py-0.5 text-[11px] font-medium text-ink">
                ⚡ Auto-fill: {PREFILL_SOURCES[q.prefill].label}
              </p>
            )}

            {q.visibilityRule && conditionSource && (
              <p className="mt-1.5 inline-block bg-sky/35 px-2 py-0.5 text-[11px] font-medium text-title">
                ↳ Only if &ldquo;{conditionSource.label.slice(0, 30)}&rdquo; {q.visibilityRule.operator.replace("_", " ")} &ldquo;{q.visibilityRule.value}&rdquo;
              </p>
            )}

            {typeMeta.hasOptions && q.options && (
              <ul className="mt-2 space-y-1 text-xs text-ink/75">
                {q.options.slice(0, 5).map((opt) => {
                  const branchTxt = q.branchByOption ? branchPillLabel(opt.next, sections) : null;
                  return (
                    <li key={opt.id} className="flex flex-wrap items-center gap-2">
                      <span className="w-4 text-center text-ink/45">
                        {q.type === "multiple_choice" ? "☐" : q.type === "dropdown" ? "•" : "◯"}
                      </span>
                      <span>{opt.label}</span>
                      {branchTxt && (
                        <span className="bg-amber/40 px-1.5 py-0.5 text-[10px] font-semibold text-title">
                          {branchTxt}
                        </span>
                      )}
                    </li>
                  );
                })}
                {q.options.length > 5 && (
                  <li className="text-ink/50">+ {q.options.length - 5} more</li>
                )}
              </ul>
            )}
          </div>

          <span className="shrink-0 bg-panel px-2 py-1 text-[11px] font-medium text-ink/70">
            {typeMeta.label}
            {q.type === "date" && q.includeTime ? " + Time" : ""}
          </span>
        </div>
      </div>
    );
  }

  // ---- ACTIVE FOCUSED EDITOR CARD (Uniform padding & alignment) ----
  return (
    <div
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className="space-y-3 border-2 border-line border-l-[5px] border-l-acm bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5"
    >
      {/* Row 1: Title + Type (exact same h-10 height) */}
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          type="text"
          value={q.label}
          onChange={(e) => onChange((prev) => ({ ...prev, label: e.target.value }))}
          placeholder="Question title..."
          className="h-10 min-w-48 flex-1 border-2 border-control bg-surface px-3 text-sm font-semibold text-ink focus:border-acm focus:outline-none"
          maxLength={300}
        />
        <select
          aria-label="Question type"
          value={q.type}
          onChange={(e) => handleTypeChange(e.target.value as QuestionType)}
          className="h-10 border-2 border-control bg-panel px-3 text-xs font-semibold text-ink focus:border-acm focus:outline-none"
        >
          {Object.entries(QUESTION_TYPES).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
      </div>

      {/* Optional description */}
      {showDesc && (
        <input
          type="text"
          value={q.description ?? ""}
          onChange={(e) => onChange((prev) => ({ ...prev, description: e.target.value || undefined }))}
          placeholder="Helper text or instructions (optional)"
          className="h-9 w-full border-2 border-ink/25 bg-surface px-3 text-xs text-ink focus:border-acm focus:outline-none"
          maxLength={1000}
        />
      )}

      {/* Type-specific settings */}
      {(q.type === "short_text" || q.type === "long_text" || q.type === "email" || q.type === "phone") && (
        <input
          type="text"
          value={q.placeholder ?? ""}
          onChange={(e) => onChange((prev) => ({ ...prev, placeholder: e.target.value || undefined }))}
          placeholder="Placeholder hint (optional)"
          className="h-9 w-full border border-dashed border-ink/30 bg-panel/30 px-3 text-xs text-ink/80 focus:border-acm focus:outline-none"
          maxLength={160}
        />
      )}

      {(q.type === "short_text" || q.type === "email" || q.type === "number") && (
        <div className="flex flex-wrap items-center gap-2 border border-dashed border-ink/25 bg-panel/40 px-3 py-2 text-xs">
          <label htmlFor={`prefill-${q.id}`} className="font-semibold text-title">
            ⚡ Auto-fill for signed-in students:
          </label>
          <select
            id={`prefill-${q.id}`}
            value={q.prefill ?? "none"}
            onChange={(e) => {
              const v = e.target.value as PrefillSource;
              onChange((prev) => ({ ...prev, prefill: v === "none" ? undefined : v }));
            }}
            className="h-8 border-2 border-control bg-surface px-2 text-xs text-ink focus:border-acm focus:outline-none"
          >
            {Object.entries(PREFILL_SOURCES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {(q.type === "short_text" || q.type === "long_text" || q.type === "email" || q.type === "phone") && (
        <div className="space-y-2 border border-dashed border-ink/25 bg-panel/30 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-title">✓ Validation rules</span>
            {q.type === "short_text" && (
              <button
                type="button"
                onClick={() =>
                  onChange((prev) => ({
                    ...prev,
                    digitsOnly: true,
                    minLength: 8,
                    maxLength: 8,
                    uniqueAcrossResponses: true,
                  }))
                }
                className="border border-ink/25 bg-surface px-2 py-0.5 text-[11px] font-semibold text-acm-dark hover:border-acm hover:bg-sky/30"
              >
                Preset: PSUT ID (8 digits · unique)
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5">
              <span>Min len</span>
              <input
                type="number"
                min={1}
                max={5000}
                value={q.minLength ?? ""}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    minLength: e.target.value === "" ? undefined : Math.max(1, Number(e.target.value)),
                  }))
                }
                placeholder="Any"
                className="h-8 w-20 border-2 border-control bg-surface px-2 text-xs"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span>Max len</span>
              <input
                type="number"
                min={1}
                max={5000}
                value={q.maxLength ?? ""}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    maxLength: e.target.value === "" ? undefined : Math.max(1, Number(e.target.value)),
                  }))
                }
                placeholder="Any"
                className="h-8 w-20 border-2 border-control bg-surface px-2 text-xs"
              />
            </label>
            {q.type === "short_text" && (
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(q.digitsOnly)}
                  onChange={(e) => onChange((prev) => ({ ...prev, digitsOnly: e.target.checked || undefined }))}
                  className="accent-[var(--color-acm)]"
                />
                <span>Numbers only (0–9)</span>
              </label>
            )}
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={Boolean(q.uniqueAcrossResponses)}
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, uniqueAcrossResponses: e.target.checked || undefined }))
                }
                className="accent-[var(--color-acm)]"
              />
              <span>Unique across responses</span>
            </label>
          </div>
        </div>
      )}

      {q.type === "date" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-dashed border-ink/25 bg-panel/40 px-3 py-2 text-xs">
          <span className="text-ink/75">Calendar date picker with Today / Tomorrow presets</span>
          <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-title">
            <input
              type="checkbox"
              checked={Boolean(q.includeTime)}
              onChange={(e) => onChange((prev) => ({ ...prev, includeTime: e.target.checked || undefined }))}
              className="accent-[var(--color-acm)]"
            />
            <span>Include time</span>
          </label>
        </div>
      )}

      {q.type === "number" && (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5">
            <span>Min</span>
            <input
              type="number"
              value={q.min ?? ""}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, min: e.target.value === "" ? undefined : Number(e.target.value) }))
              }
              placeholder="Any"
              className="h-9 w-24 border-2 border-control bg-surface px-2.5 text-xs"
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span>Max</span>
            <input
              type="number"
              value={q.max ?? ""}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, max: e.target.value === "" ? undefined : Number(e.target.value) }))
              }
              placeholder="Any"
              className="h-9 w-24 border-2 border-control bg-surface px-2.5 text-xs"
            />
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={Boolean(q.integerOnly)}
              onChange={(e) => onChange((prev) => ({ ...prev, integerOnly: e.target.checked || undefined }))}
              className="accent-[var(--color-acm)]"
            />
            <span>Whole numbers only</span>
          </label>
        </div>
      )}

      {q.type === "linear_scale" && (
        <div className="space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5">
              <span>From</span>
              <select
                value={q.min ?? 1}
                onChange={(e) => onChange((prev) => ({ ...prev, min: Number(e.target.value) }))}
                className="h-9 border-2 border-control bg-surface px-2.5 text-xs"
              >
                <option value={0}>0</option>
                <option value={1}>1</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span>to</span>
              <select
                value={q.max ?? 5}
                onChange={(e) => onChange((prev) => ({ ...prev, max: Number(e.target.value) }))}
                className="h-9 border-2 border-control bg-surface px-2.5 text-xs"
              >
                {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={q.minLabel ?? ""}
              onChange={(e) => onChange((prev) => ({ ...prev, minLabel: e.target.value || undefined }))}
              placeholder={`Label for ${q.min ?? 1} (e.g. Beginner)`}
              className="h-9 border-2 border-ink/25 bg-surface px-3 text-xs"
            />
            <input
              type="text"
              value={q.maxLabel ?? ""}
              onChange={(e) => onChange((prev) => ({ ...prev, maxLabel: e.target.value || undefined }))}
              placeholder={`Label for ${q.max ?? 5} (e.g. Expert)`}
              className="h-9 border-2 border-ink/25 bg-surface px-3 text-xs"
            />
          </div>
        </div>
      )}

      {typeMeta.hasOptions && (
        <div className="space-y-2">
          {(q.options ?? []).map((opt, oi) => (
            <div key={opt.id} className="flex flex-wrap items-center gap-2">
              <span className="w-5 text-center text-xs text-ink/55" aria-hidden>
                {q.type === "multiple_choice" ? "☐" : q.type === "dropdown" ? `${oi + 1}.` : "◯"}
              </span>
              <input
                type="text"
                value={opt.label}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    options: (prev.options ?? []).map((o, i) => (i === oi ? { ...o, label: e.target.value } : o)),
                  }))
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addOption();
                  }
                }}
                placeholder={`Option ${oi + 1}`}
                className="h-9 min-w-40 flex-1 border-2 border-control bg-surface px-3 text-sm text-ink focus:border-acm focus:outline-none"
                maxLength={200}
              />

              {typeMeta.canBranch && q.branchByOption && (
                <select
                  aria-label={`Destination for ${opt.label}`}
                  value={branchToString(opt.next)}
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      options: (prev.options ?? []).map((o, i) =>
                        i === oi ? { ...o, next: stringToBranch(e.target.value) } : o,
                      ),
                    }))
                  }
                  className="h-9 border-2 border-control bg-panel px-2.5 text-xs text-ink focus:border-acm focus:outline-none"
                >
                  <option value="continue">↳ Continue</option>
                  {sections.map((s, si) =>
                    s.id === currentSectionId ? null : (
                      <option key={s.id} value={`goto:${s.id}`}>
                        ↳ Section {si + 1}
                        {s.title ? `: ${s.title}` : ""}
                      </option>
                    ),
                  )}
                  <option value="submit">↳ Submit form</option>
                </select>
              )}

              {(q.options?.length ?? 0) > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    onChange((prev) => ({
                      ...prev,
                      options: (prev.options ?? []).filter((_, i) => i !== oi),
                    }))
                  }
                  className="inline-flex h-9 w-9 items-center justify-center border border-ink/20 text-xs text-ink/60 hover:border-signal hover:text-signal"
                  title="Remove option"
                >
                  ✕
                </button>
              )}
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            <button
              type="button"
              onClick={addOption}
              className="font-semibold text-acm-dark underline hover:text-acm"
            >
              + Add option
            </button>
            {q.type !== "dropdown" && (
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(q.allowOther)}
                  onChange={(e) => onChange((prev) => ({ ...prev, allowOther: e.target.checked || undefined }))}
                  className="accent-[var(--color-acm)]"
                />
                <span>Allow &ldquo;Other&rdquo;</span>
              </label>
            )}
          </div>
        </div>
      )}

      {/* Inline Conditional Visibility Rule */}
      {showCondition && (
        <div className="border-2 border-acm/40 bg-sky/20 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-title">Only show this question when:</span>
            <button
              type="button"
              onClick={() => {
                setShowCondition(false);
                onChange((prev) => ({ ...prev, visibilityRule: undefined }));
              }}
              className="text-signal underline"
            >
              Remove
            </button>
          </div>
          {earlierQuestions.length === 0 ? (
            <p className="mt-1 text-ink/70">Add a question above this one first.</p>
          ) : (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select
                aria-label="Condition question"
                value={q.visibilityRule?.questionId ?? ""}
                onChange={(e) => {
                  const targetId = e.target.value;
                  const src = earlierQuestions.find((eq) => eq.id === targetId);
                  const firstOpt = src?.options?.[0]?.label ?? "";
                  onChange((prev) => ({
                    ...prev,
                    visibilityRule: targetId
                      ? {
                          questionId: targetId,
                          operator: src?.type === "multiple_choice" ? "includes" : "equals",
                          value: firstOpt,
                        }
                      : undefined,
                  }));
                }}
                className="h-8 max-w-full border-2 border-control bg-surface px-2 text-xs"
              >
                <option value="">Pick an earlier question…</option>
                {earlierQuestions.map((eq) => (
                  <option key={eq.id} value={eq.id}>
                    {eq.label.slice(0, 50)}
                  </option>
                ))}
              </select>

              {q.visibilityRule?.questionId && (
                <>
                  <select
                    aria-label="Condition operator"
                    value={q.visibilityRule.operator}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        visibilityRule: prev.visibilityRule
                          ? { ...prev.visibilityRule, operator: e.target.value as VisibilityOperator }
                          : undefined,
                      }))
                    }
                    className="h-8 border-2 border-control bg-surface px-2 text-xs"
                  >
                    <option value="equals">equals</option>
                    <option value="not_equals">does not equal</option>
                    <option value="includes">includes</option>
                  </select>

                  {conditionSource?.options?.length ? (
                    <select
                      aria-label="Condition value"
                      value={q.visibilityRule.value}
                      onChange={(e) =>
                        onChange((prev) => ({
                          ...prev,
                          visibilityRule: prev.visibilityRule
                            ? { ...prev.visibilityRule, value: e.target.value }
                            : undefined,
                        }))
                      }
                      className="h-8 border-2 border-control bg-surface px-2 text-xs"
                    >
                      {conditionSource.options.map((o) => (
                        <option key={o.id} value={o.label}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={q.visibilityRule.value}
                      onChange={(e) =>
                        onChange((prev) => ({
                          ...prev,
                          visibilityRule: prev.visibilityRule
                            ? { ...prev.visibilityRule, value: e.target.value }
                            : undefined,
                        }))
                      }
                      placeholder="Value..."
                      className="h-8 w-36 border-2 border-control bg-surface px-2 text-xs"
                    />
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Clean, Perfectly Aligned Card Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink/15 pt-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setShowDesc((v) => !v)}
            className={`underline ${showDesc ? "font-semibold text-acm-dark" : "text-ink/70 hover:text-ink"}`}
          >
            {showDesc ? "Hide help text" : "+ Help text"}
          </button>
          <button
            type="button"
            onClick={() => setShowCondition((v) => !v)}
            className={`underline ${showCondition || q.visibilityRule ? "font-semibold text-acm-dark" : "text-ink/70 hover:text-ink"}`}
          >
            ↳ Show if…
          </button>
          {typeMeta.canBranch && (
            <label className="flex cursor-pointer items-center gap-1.5 font-medium text-ink">
              <input
                type="checkbox"
                checked={Boolean(q.branchByOption)}
                onChange={(e) => onChange((prev) => ({ ...prev, branchByOption: e.target.checked || undefined }))}
                className="accent-[var(--color-acm)]"
              />
              <span>Branch by answer</span>
            </label>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <label className="mr-2 flex cursor-pointer items-center gap-1.5 font-semibold text-title">
            <input
              type="checkbox"
              checked={q.required}
              onChange={(e) => onChange((prev) => ({ ...prev, required: e.target.checked }))}
              className="accent-[var(--color-signal)]"
            />
            <span>Required</span>
          </label>
          <button
            type="button"
            onClick={() => onMove(-1)}
            disabled={qIdx === 0}
            className="inline-flex h-8 w-8 items-center justify-center border border-ink/25 bg-panel text-xs hover:border-line disabled:opacity-35"
            title="Move up"
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => onMove(1)}
            disabled={qIdx === totalInSection - 1}
            className="inline-flex h-8 w-8 items-center justify-center border border-ink/25 bg-panel text-xs hover:border-line disabled:opacity-35"
            title="Move down"
          >
            ↓
          </button>
          <button
            type="button"
            onClick={onDuplicate}
            className="inline-flex h-8 w-8 items-center justify-center border border-ink/25 bg-panel text-xs hover:border-line"
            title="Duplicate"
          >
            ⧉
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="inline-flex h-8 w-8 items-center justify-center border border-ink/25 bg-panel text-xs text-signal hover:border-signal"
            title="Delete"
          >
            ✕
          </button>
        </div>
      </div>
    </div>
  );
}
