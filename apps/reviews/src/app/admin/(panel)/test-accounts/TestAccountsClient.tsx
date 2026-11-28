"use client";

import { useActionState, useState } from "react";
import { createReviewsTestAction, type ReviewsTestActionState } from "@/app/admin/test-actions";
import {
  DEFAULT_REVIEWS_CONFIG,
  REVIEWS_TEST_TEMPLATES,
  type ReviewsTestConfig,
  type ReviewsTestRole,
  type ScoreProfile,
  TTL_OPTIONS,
} from "@/lib/test-presets";

export function TestAccountsClient() {
  const [config, setConfig] = useState<ReviewsTestConfig>(DEFAULT_REVIEWS_CONFIG);
  const [selected, setSelected] = useState<string>("custom");
  const [state, action, pending] = useActionState<ReviewsTestActionState, FormData>(createReviewsTestAction, undefined);

  const patch = <K extends keyof ReviewsTestConfig>(key: K, value: ReviewsTestConfig[K]) => {
    setSelected("custom");
    setConfig((prev) => ({ ...prev, [key]: value }));
  };

  const applyTemplate = (id: string) => {
    const t = REVIEWS_TEST_TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    setSelected(id);
    setConfig({ ...t.config });
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="font-pixel text-[10px] text-navy">1. PICK A PREFILLED TEMPLATE (OPTIONAL)</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {REVIEWS_TEST_TEMPLATES.map((t) => {
            const active = selected === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => applyTemplate(t.id)}
                className={`border-[3px] border-ink p-3 text-left transition ${
                  active ? "bg-amber text-ink shadow-[4px_4px_0_#111]" : "bg-white text-ink hover:bg-paper"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-sans text-sm font-bold">{t.label}</span>
                  <span className="border border-ink bg-navy px-1.5 py-0.5 font-pixel text-[8px] text-phosphor">
                    {t.badge}
                  </span>
                </div>
                <p className="mt-1 font-sans text-xs text-ink/80">{t.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      <form action={action} className="space-y-4">
        {state?.error && <div className="border-[3px] border-ink bg-signal p-3 text-sm font-semibold text-white">{state.error}</div>}
        {state?.ok && <div className="border-[3px] border-ink bg-phosphor p-3 text-sm font-semibold text-ink">{state.ok}</div>}

        <div className="space-y-3 border-[3px] border-ink bg-white p-4">
          <h2 className="font-pixel text-[10px] text-navy">2. ACCOUNT SETTINGS</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="block text-xs font-bold uppercase">Role</span>
              <select
                name="role"
                value={config.role}
                onChange={(e) => patch("role", e.target.value as ReviewsTestRole)}
                className="w-full border-2 border-ink bg-paper px-2.5 py-1.5 text-sm"
              >
                <option value="trainer">Trainer portal</option>
                <option value="admin">Sandboxed admin</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="block text-xs font-bold uppercase">Display name</span>
              <input
                name="name"
                value={config.name}
                onChange={(e) => patch("name", e.target.value)}
                placeholder="Auto-generated if blank"
                className="w-full border-2 border-ink bg-paper px-2.5 py-1.5 text-sm"
              />
            </label>

            <label className="block space-y-1">
              <span className="block text-xs font-bold uppercase">Lifetime (TTL)</span>
              <select
                name="ttlMinutes"
                value={config.ttlMinutes}
                onChange={(e) => patch("ttlMinutes", Number(e.target.value))}
                className="w-full border-2 border-ink bg-paper px-2.5 py-1.5 text-sm"
              >
                {TTL_OPTIONS.map((o) => (
                  <option key={o.minutes} value={o.minutes}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {config.role === "trainer" && (
          <div className="space-y-3 border-[3px] border-ink bg-white p-4">
            <h2 className="font-pixel text-[10px] text-navy">3. CUSTOMIZABLE LECTURES &amp; REVIEWS DATA</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="block text-xs font-bold uppercase">Lectures (0–8)</span>
                <input
                  name="lectureCount"
                  type="number"
                  min={0}
                  max={8}
                  value={config.lectureCount}
                  onChange={(e) => patch("lectureCount", Number(e.target.value))}
                  className="w-full border-2 border-ink bg-paper px-2.5 py-1.5 text-sm"
                />
              </label>

              <label className="block space-y-1">
                <span className="block text-xs font-bold uppercase">Currently open (0–2)</span>
                <input
                  name="openLectures"
                  type="number"
                  min={0}
                  max={2}
                  value={config.openLectures}
                  onChange={(e) => patch("openLectures", Number(e.target.value))}
                  className="w-full border-2 border-ink bg-paper px-2.5 py-1.5 text-sm"
                />
              </label>

              <label className="block space-y-1">
                <span className="block text-xs font-bold uppercase">Reviews / lecture (0–20)</span>
                <input
                  name="reviewsPerLecture"
                  type="number"
                  min={0}
                  max={20}
                  value={config.reviewsPerLecture}
                  onChange={(e) => patch("reviewsPerLecture", Number(e.target.value))}
                  className="w-full border-2 border-ink bg-paper px-2.5 py-1.5 text-sm"
                />
              </label>

              <label className="block space-y-1">
                <span className="block text-xs font-bold uppercase">Score profile</span>
                <select
                  name="scoreProfile"
                  value={config.scoreProfile}
                  onChange={(e) => patch("scoreProfile", e.target.value as ScoreProfile)}
                  className="w-full border-2 border-ink bg-paper px-2.5 py-1.5 text-sm"
                >
                  <option value="high">High (4–5)</option>
                  <option value="mixed">Mixed (2–5)</option>
                  <option value="low">Low (2–3)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="block text-xs font-bold uppercase">Filter-held comments (0–5)</span>
                <input
                  name="heldComments"
                  type="number"
                  min={0}
                  max={5}
                  value={config.heldComments}
                  onChange={(e) => patch("heldComments", Number(e.target.value))}
                  className="w-full border-2 border-ink bg-paper px-2.5 py-1.5 text-sm"
                />
              </label>

              <label className="block space-y-1">
                <span className="block text-xs font-bold uppercase">Reported comments (0–3)</span>
                <input
                  name="reportedComments"
                  type="number"
                  min={0}
                  max={3}
                  value={config.reportedComments}
                  onChange={(e) => patch("reportedComments", Number(e.target.value))}
                  className="w-full border-2 border-ink bg-paper px-2.5 py-1.5 text-sm"
                />
              </label>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-3">
          <button type="submit" name="switchNow" value="1" disabled={pending} className="btn">
            {pending ? "CREATING…" : "▶ CREATE & SIGN IN"}
          </button>
          <button type="submit" name="switchNow" value="0" disabled={pending} className="btn btn-ghost">
            CREATE ONLY
          </button>
        </div>
      </form>
    </div>
  );
}
