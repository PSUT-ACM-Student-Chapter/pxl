"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ContestPrewarmStatus } from "@/lib/cas-packfile";
import type { ClusterTopologySummary } from "@/lib/icpc-cluster-sync";
import type { IcpcScalingSettings } from "@/lib/icpc-scaling-settings-core";
import {
  computeLoadedSectionsAfterRefresh,
  type StudioSectionKey,
} from "@/lib/icpc-studio-sections";
import type { TestcasePreviewSummary } from "@/lib/icpc-testcase-preview";
import type {
  GlobalIcpcPolicyRoleSummary,
  PastJudgeContestOption,
} from "../RolesAndNotificationsPanel";
import type { AuditLogEntry, DomjudgeStatus, FormOption } from "../_types";

export type StudioCodeArchiveStats = {
  teamsWithFiles: number;
  totalWorkspaceFiles: number;
  archivedSubmissions: number;
};

type InitialSectionProps = {
  slug: string;
  refreshEpoch: number;
  initialLoadedSections: StudioSectionKey[];
  availableForms: FormOption[];
  auditLog: AuditLogEntry[];
  codeArchiveStats: StudioCodeArchiveStats;
  pastJudgeContests: PastJudgeContestOption[];
  globalPolicyRoles: GlobalIcpcPolicyRoleSummary[];
  casPrewarmStatus: ContestPrewarmStatus | null;
  testcasePreviews: TestcasePreviewSummary[];
  clusterTopology: ClusterTopologySummary | null;
  initialScalingSettings: IcpcScalingSettings;
  domjudge: DomjudgeStatus;
};

export function useStudioLazySections({
  slug,
  refreshEpoch,
  initialLoadedSections,
  availableForms: ssrForms,
  auditLog: ssrAuditLog,
  codeArchiveStats: ssrCodeArchiveStats,
  pastJudgeContests: ssrPastJudgeContests,
  globalPolicyRoles: ssrGlobalPolicyRoles,
  casPrewarmStatus: ssrCasPrewarmStatus,
  testcasePreviews: ssrTestcasePreviews,
  clusterTopology: ssrClusterTopology,
  initialScalingSettings: ssrScalingSettings,
  domjudge: ssrDomjudge,
}: InitialSectionProps) {
  const [loaded, setLoaded] = useState<Partial<Record<StudioSectionKey, boolean>>>(() =>
    computeLoadedSectionsAfterRefresh(initialLoadedSections),
  );
  const [loading, setLoading] = useState<Partial<Record<StudioSectionKey, boolean>>>({});
  const [errors, setErrors] = useState<Partial<Record<StudioSectionKey, string>>>({});

  const [formsState, setFormsState] = useState<FormOption[]>(ssrForms);
  const [auditState, setAuditState] = useState<AuditLogEntry[]>(ssrAuditLog);
  const [codeArchiveStatsState, setCodeArchiveStatsState] =
    useState<StudioCodeArchiveStats>(ssrCodeArchiveStats);
  const [pastJudgeContestsState, setPastJudgeContestsState] =
    useState<PastJudgeContestOption[]>(ssrPastJudgeContests);
  const [globalPolicyRolesState, setGlobalPolicyRolesState] =
    useState<GlobalIcpcPolicyRoleSummary[]>(ssrGlobalPolicyRoles);
  const [staffPushCountsState, setStaffPushCountsState] = useState<Record<string, number> | null>(null);
  const [casPrewarmState, setCasPrewarmState] = useState<ContestPrewarmStatus | null>(ssrCasPrewarmStatus);
  const [testcasePreviewsState, setTestcasePreviewsState] =
    useState<TestcasePreviewSummary[]>(ssrTestcasePreviews);
  const [clusterTopologyState, setClusterTopologyState] =
    useState<ClusterTopologySummary | null>(ssrClusterTopology);
  const [scalingSettingsState, setScalingSettingsState] =
    useState<IcpcScalingSettings>(ssrScalingSettings);
  const [domjudgeState, setDomjudgeState] = useState<DomjudgeStatus>(ssrDomjudge);

  const loadedRef = useRef<Set<StudioSectionKey>>(new Set(initialLoadedSections));
  const inFlightRef = useRef<Set<StudioSectionKey>>(new Set());
  const abortMapRef = useRef<Map<StudioSectionKey, AbortController>>(new Map());
  const committedRefreshEpochRef = useRef<number>(refreshEpoch);
  const requestEpochRef = useRef<number>(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const abortMap = abortMapRef.current;
    return () => {
      mountedRef.current = false;
      for (const ctrl of abortMap.values()) ctrl.abort();
      abortMap.clear();
    };
  }, []);

  // Re-sync SSR-hydrated sections when server props refresh. When refreshEpoch advances
  // (after router.refresh()), abort in-flight pre-mutation fetches and evict stale non-SSR
  // lazy sections so active/revisited tabs fetch fresh state.
  const ssrSectionKey = initialLoadedSections.join(",");
  useEffect(() => {
    const ssrSet = new Set(initialLoadedSections);
    const t = setTimeout(() => {
      const didRefreshEpochAdvance = committedRefreshEpochRef.current !== refreshEpoch;
      if (didRefreshEpochAdvance) {
        committedRefreshEpochRef.current = refreshEpoch;
        requestEpochRef.current += 1;
        for (const ctrl of abortMapRef.current.values()) ctrl.abort();
        abortMapRef.current.clear();
        inFlightRef.current.clear();
      }

      if (ssrSet.has("forms")) setFormsState(ssrForms);
      if (ssrSet.has("audit")) setAuditState(ssrAuditLog);
      if (ssrSet.has("ceremony")) setCodeArchiveStatsState(ssrCodeArchiveStats);
      if (ssrSet.has("roles")) {
        setPastJudgeContestsState(ssrPastJudgeContests);
        setGlobalPolicyRolesState(ssrGlobalPolicyRoles);
        setStaffPushCountsState(null);
      }
      if (ssrSet.has("infra")) {
        setCasPrewarmState(ssrCasPrewarmStatus);
        setTestcasePreviewsState(ssrTestcasePreviews);
        setClusterTopologyState(ssrClusterTopology);
        setScalingSettingsState(ssrScalingSettings);
      }
      if (ssrSet.has("domjudge")) {
        setDomjudgeState(ssrDomjudge);
      }

      if (didRefreshEpochAdvance) {
        loadedRef.current = new Set(ssrSet);
        setLoaded(computeLoadedSectionsAfterRefresh(initialLoadedSections));
        setLoading({});
        setErrors({});
      } else {
        for (const s of ssrSet) loadedRef.current.add(s);
        setLoaded((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const s of ssrSet) {
            if (!next[s]) {
              next[s] = true;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    refreshEpoch,
    ssrSectionKey,
    ssrForms,
    ssrAuditLog,
    ssrCodeArchiveStats,
    ssrPastJudgeContests,
    ssrGlobalPolicyRoles,
    ssrCasPrewarmStatus,
    ssrTestcasePreviews,
    ssrClusterTopology,
    ssrScalingSettings,
    ssrDomjudge,
  ]);

  const ensureSection = useCallback(
    async (section: StudioSectionKey, opts?: { force?: boolean }) => {
      if (!opts?.force && (loadedRef.current.has(section) || inFlightRef.current.has(section))) {
        return;
      }
      if (inFlightRef.current.has(section)) return;
      inFlightRef.current.add(section);
      const requestEpoch = requestEpochRef.current;
      const controller = new AbortController();
      abortMapRef.current.get(section)?.abort();
      abortMapRef.current.set(section, controller);

      setLoading((prev) => ({ ...prev, [section]: true }));
      setErrors((prev) => {
        if (!prev[section]) return prev;
        const next = { ...prev };
        delete next[section];
        return next;
      });

      try {
        const res = await fetch(
          `/api/icpc/${encodeURIComponent(slug)}/admin/section?section=${encodeURIComponent(section)}`,
          { cache: "no-store", signal: controller.signal },
        );
        const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!mountedRef.current || requestEpochRef.current !== requestEpoch) return;
        if (!res.ok || !body?.ok) {
          const msg =
            typeof body?.error === "string" ? body.error : `Failed to load section (HTTP ${res.status}).`;
          setErrors((prev) => ({ ...prev, [section]: msg }));
          return;
        }

        if (section === "forms" && Array.isArray(body.availableForms)) {
          setFormsState(body.availableForms as FormOption[]);
        } else if (section === "audit" && Array.isArray(body.auditLog)) {
          setAuditState(body.auditLog as AuditLogEntry[]);
        } else if (section === "ceremony" && body.codeArchiveStats && typeof body.codeArchiveStats === "object") {
          setCodeArchiveStatsState(body.codeArchiveStats as StudioCodeArchiveStats);
        } else if (section === "roles") {
          if (Array.isArray(body.pastJudgeContests)) {
            setPastJudgeContestsState(body.pastJudgeContests as PastJudgeContestOption[]);
          }
          if (Array.isArray(body.globalPolicyRoles)) {
            setGlobalPolicyRolesState(body.globalPolicyRoles as GlobalIcpcPolicyRoleSummary[]);
          }
          if (body.staffPushCounts && typeof body.staffPushCounts === "object") {
            setStaffPushCountsState(body.staffPushCounts as Record<string, number>);
          }
        } else if (section === "infra") {
          if ("casPrewarmStatus" in body) {
            setCasPrewarmState((body.casPrewarmStatus ?? null) as ContestPrewarmStatus | null);
          }
          if (Array.isArray(body.testcasePreviews)) {
            setTestcasePreviewsState(body.testcasePreviews as TestcasePreviewSummary[]);
          }
          if ("clusterTopology" in body) {
            setClusterTopologyState((body.clusterTopology ?? null) as ClusterTopologySummary | null);
          }
          if (body.scalingSettings && typeof body.scalingSettings === "object") {
            setScalingSettingsState(body.scalingSettings as IcpcScalingSettings);
          }
        } else if (section === "domjudge" && body.domjudge && typeof body.domjudge === "object") {
          setDomjudgeState(body.domjudge as DomjudgeStatus);
        }

        loadedRef.current.add(section);
        setLoaded((prev) => ({ ...prev, [section]: true }));
      } catch (err) {
        if (!mountedRef.current || requestEpochRef.current !== requestEpoch) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setErrors((prev) => ({
          ...prev,
          [section]: "Network error loading section.",
        }));
      } finally {
        if (requestEpochRef.current === requestEpoch) {
          inFlightRef.current.delete(section);
          if (abortMapRef.current.get(section) === controller) {
            abortMapRef.current.delete(section);
          }
          if (mountedRef.current) {
            setLoading((prev) => ({ ...prev, [section]: false }));
          }
        }
      }
    },
    [slug],
  );

  return {
    loaded,
    loading,
    errors,
    ensureSection,
    availableForms: formsState,
    auditLog: auditState,
    codeArchiveStats: codeArchiveStatsState,
    pastJudgeContests: pastJudgeContestsState,
    globalPolicyRoles: globalPolicyRolesState,
    staffPushCounts: staffPushCountsState,
    casPrewarmStatus: casPrewarmState,
    testcasePreviews: testcasePreviewsState,
    clusterTopology: clusterTopologyState,
    scalingSettings: scalingSettingsState,
    domjudge: domjudgeState,
  };
}
