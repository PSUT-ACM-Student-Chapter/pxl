import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { getGlobalTtlCache, getIcpcConfigGen } from "@/lib/icpc-runtime-cache";
import { parseStudioSectionKey } from "@/lib/icpc-studio-sections";
import { policyForUser } from "@/lib/policy";
import { loadDomjudgeHealth } from "@/app/icpc/[slug]/admin/domjudge-health";
import {
  loadStudioAuditLog,
  loadStudioCeremonyExtras,
  loadStudioForms,
  loadStudioInfraExtras,
  loadStudioRolesExtras,
} from "@/app/icpc/[slug]/admin/_loaders/studio-loaders";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };
const SECTION_CACHE_TTL_MS = 4_000;
const studioSectionCache = getGlobalTtlCache<Record<string, unknown>>("icpc:admin-section", 60);

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const user = await currentUser();
  if (!user) {
    return Response.json({ ok: false, error: "Unauthorized." }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404, headers: NO_STORE_HEADERS });
  }

  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: NO_STORE_HEADERS });
  }

  const url = new URL(request.url);
  const section = parseStudioSectionKey(url.searchParams.get("section"));
  if (!section) {
    return Response.json({ ok: false, error: "Unknown studio section." }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const cacheGen = getIcpcConfigGen();

  try {
    switch (section) {
      case "forms": {
        const policy = await policyForUser(user);
        if (!policy.can("forms.manage")) {
          return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: NO_STORE_HEADERS });
        }
        const payload = await studioSectionCache.getOrLoad(
          `forms:g${cacheGen}`,
          SECTION_CACHE_TTL_MS,
          async () => ({ ok: true, section, availableForms: await loadStudioForms() }),
        );
        return Response.json(payload, { headers: NO_STORE_HEADERS });
      }
      case "audit": {
        const payload = await studioSectionCache.getOrLoad(
          `${contest.id}:audit:g${cacheGen}`,
          SECTION_CACHE_TTL_MS,
          async () => ({ ok: true, section, auditLog: await loadStudioAuditLog(contest.id) }),
        );
        return Response.json(payload, { headers: NO_STORE_HEADERS });
      }
      case "ceremony": {
        const payload = await studioSectionCache.getOrLoad(
          `${contest.id}:ceremony:g${cacheGen}`,
          SECTION_CACHE_TTL_MS,
          async () => ({ ok: true, section, ...(await loadStudioCeremonyExtras(contest.id)) }),
        );
        return Response.json(payload, { headers: NO_STORE_HEADERS });
      }
      case "roles": {
        const canGlobalManage = await hasIcpcPermission(user, "icpc.manage");
        const scopeKey = canGlobalManage ? "global" : user.id;
        const payload = await studioSectionCache.getOrLoad(
          `${contest.id}:roles:${scopeKey}:g${cacheGen}`,
          SECTION_CACHE_TTL_MS,
          async () => ({
            ok: true,
            section,
            ...(await loadStudioRolesExtras({
              contestId: contest.id,
              userId: user.id,
              canGlobalManage,
            })),
          }),
        );
        return Response.json(payload, { headers: NO_STORE_HEADERS });
      }
      case "infra": {
        const canGlobalManage = await hasIcpcPermission(user, "icpc.manage");
        const scopeKey = canGlobalManage ? "global" : "scoped";
        const payload = await studioSectionCache.getOrLoad(
          `${contest.id}:infra:${scopeKey}:g${cacheGen}`,
          SECTION_CACHE_TTL_MS,
          async () => ({
            ok: true,
            section,
            ...(await loadStudioInfraExtras({
              contestId: contest.id,
              canGlobalManage,
            })),
          }),
        );
        return Response.json(payload, { headers: NO_STORE_HEADERS });
      }
      case "domjudge": {
        const canGlobalManage = await hasIcpcPermission(user, "icpc.manage");
        const scopeKey = canGlobalManage ? "global" : "scoped";
        const payload = await studioSectionCache.getOrLoad(
          `${contest.id}:domjudge:${scopeKey}:g${cacheGen}`,
          SECTION_CACHE_TTL_MS,
          async () => {
            const effective = await getEffectiveContestState(contest);
            const domjudge = await loadDomjudgeHealth(
              contest.domjudgeContestId,
              effective.status,
              canGlobalManage,
            );
            return { ok: true, section, domjudge };
          },
        );
        return Response.json(payload, { headers: NO_STORE_HEADERS });
      }
    }
  } catch (err) {
    console.error("[icpc] admin section load failed:", section, err);
    return Response.json(
      { ok: false, error: "Failed to load studio section." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
