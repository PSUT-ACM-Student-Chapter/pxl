"use client";

import { useActionState, useState } from "react";
import { Flash } from "@/components/Flash";
import { createTestAccountAction, type TestActionState } from "@/app/admin/test-actions";
import {
  type CoachingRole,
  DEFAULT_CONFIG,
  type RatingTrend,
  TEST_TEMPLATES,
  type TestAccountConfig,
  type TrainingRole,
  TTL_OPTIONS,
} from "@/lib/test-presets";

type Props = {
  kinds: { slug: string; label: string }[];
  tracks: { slug: string; name: string }[];
  compact?: boolean;
};

export function TestAccountsClient({ kinds, tracks, compact = false }: Props) {
  const [config, setConfig] = useState<TestAccountConfig>(DEFAULT_CONFIG);
  const [selectedTemplate, setSelectedTemplate] = useState<string>("custom");
  const [state, action, pending] = useActionState<TestActionState, FormData>(createTestAccountAction, undefined);

  const patch = <K extends keyof TestAccountConfig>(key: K, value: TestAccountConfig[K]) => {
    setSelectedTemplate("custom");
    setConfig((prev) => ({ ...prev, [key]: value }));
  };

  const applyTemplate = (id: string) => {
    const t = TEST_TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    setSelectedTemplate(id);
    setConfig({ ...t.config });
  };

  const toggleTrack = (slug: string) => {
    setSelectedTemplate("custom");
    setConfig((prev) => ({
      ...prev,
      trackSlugs: prev.trackSlugs.includes(slug)
        ? prev.trackSlugs.filter((s) => s !== slug)
        : [...prev.trackSlugs, slug],
    }));
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h3 className="font-pixel text-[10px] text-title">1. PICK A PREFILLED TEMPLATE (OPTIONAL)</h3>
        <div className={`grid gap-3 ${compact ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3"}`}>
          {TEST_TEMPLATES.map((t) => {
            const active = selectedTemplate === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => applyTemplate(t.id)}
                className={`border-[3px] p-3 text-left transition ${
                  active
                    ? "border-acm bg-sky text-ink shadow-[3px_3px_0_0_var(--color-shadow)]"
                    : "border-control bg-surface text-ink hover:bg-panel"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-sans text-sm font-bold text-title">{t.label}</span>
                  <span className="border border-line bg-console px-1.5 py-0.5 font-pixel text-[8px] text-phosphor">
                    {t.badge}
                  </span>
                </div>
                <p className="mt-1 font-sans text-xs text-ink/80">{t.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      <form action={action} className="space-y-5">
        {state?.error && <Flash>{state.error}</Flash>}
        {state?.ok && <Flash kind="ok">{state.ok}</Flash>}

        {/* Identity & Permissions */}
        <div className="space-y-3 border-[3px] border-line bg-surface p-4">
          <h3 className="font-pixel text-[10px] text-title">2. ACCOUNT &amp; PERMISSIONS</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block space-y-1">
              <span className="label block">Display name</span>
              <input
                name="name"
                value={config.name}
                onChange={(e) => patch("name", e.target.value)}
                placeholder="Auto-generated if blank"
                className="field"
              />
            </label>

            <label className="block space-y-1">
              <span className="label block">Member type</span>
              <select
                name="kind"
                value={config.kind}
                onChange={(e) => patch("kind", e.target.value)}
                className="field"
              >
                {(kinds.length ? kinds : [{ slug: "student", label: "Student" }, { slug: "trainer", label: "Trainer" }, { slug: "alumni", label: "Alumni" }]).map((k) => (
                  <option key={k.slug} value={k.slug}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="label block">Lifetime (TTL)</span>
              <select
                name="ttlMinutes"
                value={config.ttlMinutes}
                onChange={(e) => patch("ttlMinutes", Number(e.target.value))}
                className="field"
              >
                {TTL_OPTIONS.map((o) => (
                  <option key={o.minutes} value={o.minutes}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="label block">Batch year</span>
              <input
                name="batch"
                type="number"
                min={2000}
                max={2035}
                value={config.batch ?? ""}
                onChange={(e) => patch("batch", e.target.value ? Number(e.target.value) : null)}
                placeholder="Empty (tests prompt)"
                className="field"
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-4 pt-1 font-sans text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                name="isAdmin"
                checked={config.isAdmin}
                onChange={(e) => patch("isAdmin", e.target.checked)}
              />
              <span>Admin access (sandboxed)</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                name="isDeveloper"
                checked={config.isDeveloper}
                onChange={(e) => patch("isDeveloper", e.target.checked)}
              />
              <span>Developer access</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                name="discordLinked"
                checked={config.discordLinked}
                onChange={(e) => patch("discordLinked", e.target.checked)}
              />
              <span>Fake Discord linked (DMs intercepted)</span>
            </label>
          </div>
        </div>

        {/* Codeforces Data Pack */}
        <div className="space-y-3 border-[3px] border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-pixel text-[10px] text-title">3. CODEFORCES DATA</h3>
            <label className="flex items-center gap-2 font-sans text-sm font-semibold">
              <input
                type="checkbox"
                name="cfVerified"
                checked={config.cfVerified}
                onChange={(e) => patch("cfVerified", e.target.checked)}
              />
              <span>Verified CF handle</span>
            </label>
          </div>

          {config.cfVerified && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <label className="block space-y-1">
                <span className="label block">CF Rating</span>
                <input
                  name="cfRating"
                  type="number"
                  min={600}
                  max={3200}
                  step={50}
                  value={config.cfRating ?? ""}
                  onChange={(e) => patch("cfRating", e.target.value ? Number(e.target.value) : null)}
                  placeholder="Unrated"
                  className="field"
                />
              </label>

              <label className="block space-y-1">
                <span className="label block">Rating curve</span>
                <select
                  name="ratingTrend"
                  value={config.ratingTrend}
                  onChange={(e) => patch("ratingTrend", e.target.value as RatingTrend)}
                  className="field"
                >
                  <option value="rising">Rising</option>
                  <option value="flat">Flat</option>
                  <option value="volatile">Volatile</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="label block">Contests (0–12)</span>
                <input
                  name="contestCount"
                  type="number"
                  min={0}
                  max={12}
                  value={config.contestCount}
                  onChange={(e) => patch("contestCount", Number(e.target.value))}
                  className="field"
                />
              </label>

              <label className="block space-y-1">
                <span className="label block">Solves (0–150)</span>
                <input
                  name="solveCount"
                  type="number"
                  min={0}
                  max={150}
                  value={config.solveCount}
                  onChange={(e) => patch("solveCount", Number(e.target.value))}
                  className="field"
                />
              </label>

              <label className="block space-y-1">
                <span className="label block">Solve window</span>
                <select
                  name="solveSpreadDays"
                  value={config.solveSpreadDays}
                  onChange={(e) => patch("solveSpreadDays", Number(e.target.value))}
                  className="field"
                >
                  <option value={7}>Last 7 days</option>
                  <option value={30}>Last 30 days</option>
                  <option value={180}>Last 6 months</option>
                </select>
              </label>

              <label className="flex items-center gap-2 font-sans text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  name="includeStruggles"
                  checked={config.includeStruggles}
                  onChange={(e) => patch("includeStruggles", e.target.checked)}
                />
                <span>Include struggled solves (wrong tries for /progress)</span>
              </label>
            </div>
          )}
        </div>

        {/* GIT GUD, Badges & Shop */}
        {config.cfVerified && (
          <div className="space-y-3 border-[3px] border-line bg-surface p-4">
            <h3 className="font-pixel text-[10px] text-title">4. GIT GUD, DAILY GUD, BADGES &amp; SHOP</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="label block">Solved GIT GUDs (0–25)</span>
                <input
                  name="solvedQuests"
                  type="number"
                  min={0}
                  max={25}
                  value={config.solvedQuests}
                  onChange={(e) => patch("solvedQuests", Number(e.target.value))}
                  className="field"
                />
              </label>
              <label className="block space-y-1">
                <span className="label block">Quest combo (0–10)</span>
                <input
                  name="questCombo"
                  type="number"
                  min={0}
                  max={10}
                  value={config.questCombo}
                  onChange={(e) => patch("questCombo", Number(e.target.value))}
                  className="field"
                />
              </label>
              <label className="block space-y-1">
                <span className="label block">Daily Gud streak (0–7)</span>
                <input
                  name="dailyStreak"
                  type="number"
                  min={0}
                  max={7}
                  value={config.dailyStreak}
                  onChange={(e) => patch("dailyStreak", Number(e.target.value))}
                  className="field"
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-4 font-sans text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="activeQuest"
                  checked={config.activeQuest}
                  onChange={(e) => patch("activeQuest", e.target.checked)}
                />
                <span>Active GIT GUD quest</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="seedBadges"
                  checked={config.seedBadges}
                  onChange={(e) => patch("seedBadges", e.target.checked)}
                />
                <span>Starter badges &amp; showcase</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="seedShop"
                  checked={config.seedShop}
                  onChange={(e) => patch("seedShop", e.target.checked)}
                />
                <span>Shop purchases &amp; equipped frame</span>
              </label>
            </div>
          </div>
        )}

        {/* Training & Lectures + Coaching */}
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-3 border-[3px] border-line bg-surface p-4">
            <h3 className="font-pixel text-[10px] text-title">5. TRAINING &amp; SANDBOX LECTURES</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="label block">Training role</span>
                <select
                  name="trainingRole"
                  value={config.trainingRole}
                  onChange={(e) => patch("trainingRole", e.target.value as TrainingRole)}
                  className="field"
                >
                  <option value="none">None</option>
                  <option value="student">Track student</option>
                  <option value="trainer">Track trainer</option>
                  <option value="head">Head of training</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="label block">Fake lectures/items (0–8)</span>
                <input
                  name="lectureCount"
                  type="number"
                  min={0}
                  max={8}
                  value={config.lectureCount}
                  onChange={(e) => patch("lectureCount", Number(e.target.value))}
                  className="field"
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-3 font-sans text-sm">
              {(tracks.length ? tracks : [{ slug: "beginner", name: "Beginner" }, { slug: "intermediate", name: "Intermediate" }, { slug: "skillful", name: "Skillful" }]).map((t) => (
                <label key={t.slug} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    name="trackSlugs"
                    value={t.slug}
                    checked={config.trackSlugs.includes(t.slug)}
                    onChange={() => toggleTrack(t.slug)}
                  />
                  <span>{t.name}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-3 border-[3px] border-line bg-surface p-4">
            <h3 className="font-pixel text-[10px] text-title">6. COACHING, DUELS &amp; IDE</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="label block">Coaching role</span>
                <select
                  name="coachingRole"
                  value={config.coachingRole}
                  onChange={(e) => patch("coachingRole", e.target.value as CoachingRole)}
                  className="field"
                  disabled={!config.cfVerified}
                >
                  <option value="none">None</option>
                  <option value="pool">In coaching pool</option>
                  <option value="trainee">Trainee (with test coach)</option>
                  <option value="coach">Coach (with 2 test trainees)</option>
                  <option value="pending-coach">Pending coach approval</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="label block">Finished duels (0–5)</span>
                <input
                  name="duelCount"
                  type="number"
                  min={0}
                  max={5}
                  value={config.duelCount}
                  onChange={(e) => patch("duelCount", Number(e.target.value))}
                  className="field"
                  disabled={!config.cfVerified}
                />
              </label>
              <label className="block space-y-1">
                <span className="label block">IDE files (0–3)</span>
                <input
                  name="ideFileCount"
                  type="number"
                  min={0}
                  max={3}
                  value={config.ideFileCount}
                  onChange={(e) => patch("ideFileCount", Number(e.target.value))}
                  className="field"
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-4 font-sans text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="seedCoachingWorkspace"
                  checked={config.seedCoachingWorkspace}
                  onChange={(e) => patch("seedCoachingWorkspace", e.target.checked)}
                  disabled={!config.cfVerified}
                />
                <span>Full coaching workspace</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="activeDuel"
                  checked={config.activeDuel}
                  onChange={(e) => patch("activeDuel", e.target.checked)}
                  disabled={!config.cfVerified}
                />
                <span>Active duel</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="ladderRun"
                  checked={config.ladderRun}
                  onChange={(e) => patch("ladderRun", e.target.checked)}
                  disabled={!config.cfVerified}
                />
                <span>Active training ladder</span>
              </label>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" name="switchNow" value="1" disabled={pending} className="btn">
            {pending ? "CREATING…" : "▶ CREATE & SIGN IN"}
          </button>
          {!compact && (
            <button type="submit" name="switchNow" value="0" disabled={pending} className="btn btn-ghost">
              CREATE ONLY
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
