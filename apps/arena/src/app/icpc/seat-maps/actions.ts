"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { hasIcpcPermission } from "@/lib/icpc";
import {
  buildDefaultTemplateBlueprints,
  type LabBlueprint,
  type SeatMapTemplateMeta,
} from "@/lib/icpc-seat-map";
import {
  deleteSeatMapTemplate,
  duplicateSeatMapTemplate,
  saveSeatMapTemplate,
} from "@/lib/icpc-seat-map-store";

export type TemplateActionResult<T = undefined> =
  | { ok: true; message: string; data?: T }
  | { ok: false; error: string };

export async function createSeatMapTemplateAction(
  formData: FormData,
): Promise<TemplateActionResult<{ id: string; meta: SeatMapTemplateMeta }>> {
  const user = await requireUser();
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return { ok: false, error: "You need icpc.manage permission to configure seat maps." };
  }

  const name = String(formData.get("name") ?? "");
  const description = String(formData.get("description") ?? "");
  const initialLabName = String(formData.get("initialLabName") ?? "").trim() || "Lab 1";

  const saved = await saveSeatMapTemplate({
    name,
    description,
    blueprints: buildDefaultTemplateBlueprints(initialLabName),
  });
  if (!saved.ok) return saved;

  revalidatePath("/icpc");
  return {
    ok: true,
    message: `Created seat map "${saved.meta.name}".`,
    data: { id: saved.meta.id, meta: saved.meta },
  };
}

export async function saveSeatMapTemplateAction(
  templateId: string,
  name: string,
  description: string,
  blueprints: LabBlueprint[],
): Promise<TemplateActionResult<{ meta: SeatMapTemplateMeta }>> {
  const user = await requireUser();
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return { ok: false, error: "Permission denied." };
  }

  const saved = await saveSeatMapTemplate({
    id: templateId,
    name,
    description,
    blueprints,
  });
  if (!saved.ok) return saved;

  revalidatePath("/icpc");
  revalidatePath(`/icpc/seat-maps/${templateId}`);
  return {
    ok: true,
    message: `Saved seat map "${saved.meta.name}".`,
    data: { meta: saved.meta },
  };
}

export async function duplicateSeatMapTemplateAction(
  templateId: string,
): Promise<TemplateActionResult<{ id: string; meta: SeatMapTemplateMeta }>> {
  const user = await requireUser();
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return { ok: false, error: "Permission denied." };
  }

  const res = await duplicateSeatMapTemplate(templateId);
  if (!res.ok) return res;

  revalidatePath("/icpc");
  return {
    ok: true,
    message: `Duplicated as "${res.meta.name}".`,
    data: { id: res.meta.id, meta: res.meta },
  };
}

export async function deleteSeatMapTemplateAction(
  templateId: string,
): Promise<TemplateActionResult> {
  const user = await requireUser();
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return { ok: false, error: "Permission denied." };
  }

  const res = await deleteSeatMapTemplate(templateId);
  if (!res.ok) return res;

  revalidatePath("/icpc");
  return { ok: true, message: "Seat map template deleted." };
}
