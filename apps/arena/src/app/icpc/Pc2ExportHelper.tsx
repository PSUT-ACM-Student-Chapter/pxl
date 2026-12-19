"use client";

import { useState } from "react";
import { buildPc2AccountsTsv, buildPc2RosterRows } from "@/lib/pc2-config";

export type Pc2ContestOption = {
  slug: string;
  title: string;
  status: string;
};

const INPUT_CLASS =
  "w-full border-2 border-control bg-surface px-3 py-2 font-mono text-sm focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2";

function randomPass(len = 8): string {
  // 32 characters (256 % 32 === 0) for unbiased uniform selection.
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789A";
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b & 31]).join("");
}

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function Pc2ExportHelper({
  contests,
  canManage,
  filesUrl,
}: {
  contests: Pc2ContestOption[];
  canManage: boolean;
  filesUrl: string | null;
}) {
  const hasArenaContests = canManage && contests.length > 0;
  const [source, setSource] = useState<"contest" | "standalone">(hasArenaContests ? "contest" : "standalone");
  const [selectedSlug, setSelectedSlug] = useState(contests[0]?.slug ?? "");
  const [teamCountInput, setTeamCountInput] = useState("20");
  const [teamPrefix, setTeamPrefix] = useState("Team");
  const [scoreboardAccount, setScoreboardAccount] = useState("scoreboard2");
  const [scoreboardPassword, setScoreboardPassword] = useState("");
  const [judgeCountInput, setJudgeCountInput] = useState("1");
  const [judgePassword, setJudgePassword] = useState("");
  const [standaloneTsv, setStandaloneTsv] = useState<string>("");
  const [busy, setBusy] = useState<"accounts" | "cdp" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  function generateStandalone(useRandomPasswords: boolean) {
    const safeCount = clampInt(teamCountInput, 1, 200, 20);
    const safeJudges = clampInt(judgeCountInput, 0, 20, 1);
    setTeamCountInput(String(safeCount));
    setJudgeCountInput(String(safeJudges));

    const prefix = teamPrefix.trim() || "Team";
    const teams = Array.from({ length: safeCount }, (_, idx) => {
      const n = idx + 1;
      return {
        name: `${prefix} ${n}`,
        password: useRandomPasswords ? randomPass(8) : `team${n}`,
        group: "Official",
      };
    });
    const rows = buildPc2RosterRows({
      teams,
      scoreboardAccount,
      scoreboardPassword,
      judgeCount: safeJudges,
      judgePassword,
    });
    setStandaloneTsv(buildPc2AccountsTsv(rows));
    setCopied(false);
    setError(null);
  }

  async function handleArenaExport(format: "accounts" | "cdp") {
    if (!selectedSlug) return;
    const safeJudges = clampInt(judgeCountInput, 0, 20, 1);
    setJudgeCountInput(String(safeJudges));
    setBusy(format);
    setError(null);
    try {
      const res = await fetch("/api/icpc/pc2/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: selectedSlug,
          format,
          scoreboardAccount: scoreboardAccount.trim() || "scoreboard2",
          scoreboardPassword,
          judgeCount: safeJudges,
          judgePassword,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error ?? `Export failed (HTTP ${res.status}).`);
        return;
      }
      const blob = await res.blob();
      const safeSlug = selectedSlug.replace(/[^a-zA-Z0-9_-]/g, "") || "contest";
      downloadBlob(blob, format === "cdp" ? `${safeSlug}-pc2-cdp.zip` : `${safeSlug}-pc2-accounts.tsv`);
    } catch {
      setError("Network error while exporting PC² package.");
    } finally {
      setBusy(null);
    }
  }

  async function handleCopyTsv() {
    if (!standaloneTsv) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(standaloneTsv);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setError("Could not copy to clipboard — select and copy from the TSV editor below.");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {hasArenaContests ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label="PC² export source">
            <button
              type="button"
              aria-pressed={source === "contest"}
              onClick={() => {
                setSource("contest");
                setError(null);
              }}
              className={source === "contest" ? "btn btn-primary text-xs" : "btn btn-ghost text-xs"}
            >
              FROM ARENA CONTEST (accounts.tsv + CDP .zip)
            </button>
            <button
              type="button"
              aria-pressed={source === "standalone"}
              onClick={() => {
                setSource("standalone");
                setError(null);
              }}
              className={source === "standalone" ? "btn btn-primary text-xs" : "btn btn-ghost text-xs"}
            >
              STANDALONE ROSTER (accounts.tsv)
            </button>
          </div>
        ) : (
          <span className="font-pixel text-[9px] tracking-wider text-title">STANDALONE ROSTER (accounts.tsv)</span>
        )}

        {filesUrl && (
          <a href={filesUrl} target="_blank" rel="noopener noreferrer" className="btn text-xs">
            OPEN PC² FILES ▶
          </a>
        )}
      </div>

      <p className="text-sm text-ink/80">
        Export PC²-ready <code className="font-mono text-xs">accounts.tsv</code> (for <strong>PC² Admin → Accounts → Load</strong>) or a full
        Contest Data Package <code className="font-mono text-xs">.zip</code> (for <strong>Import Config → contest.yaml</strong>). Always includes
        sequential scoreboard slots up to your chosen Account Id so WTI connects on first try.
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        {source === "contest" && hasArenaContests ? (
          <div className="space-y-1 sm:col-span-2">
            <label htmlFor="pc2-exp-contest" className="block font-term text-sm uppercase text-ink/75">
              Arena ICPC Contest
            </label>
            <select
              id="pc2-exp-contest"
              value={selectedSlug}
              onChange={(e) => setSelectedSlug(e.target.value)}
              className="w-full border-2 border-control bg-surface px-3 py-2 font-term text-base focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
            >
              {contests.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.title} ({c.status})
                </option>
              ))}
            </select>
            <p className="text-xs text-ink/65">
              Uses each team&apos;s real Arena display name and lab desk passcode so printed credentials keep working if you fail over to PC².
            </p>
          </div>
        ) : (
          <>
            <div className="space-y-1">
              <label htmlFor="pc2-exp-team-count" className="block font-term text-sm uppercase text-ink/75">
                Number of Teams
              </label>
              <input
                id="pc2-exp-team-count"
                type="number"
                min={1}
                max={200}
                value={teamCountInput}
                onChange={(e) => setTeamCountInput(e.target.value)}
                onBlur={() => setTeamCountInput(String(clampInt(teamCountInput, 1, 200, 20)))}
                className={INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="pc2-exp-team-prefix" className="block font-term text-sm uppercase text-ink/75">
                Team Display Prefix
              </label>
              <input
                id="pc2-exp-team-prefix"
                type="text"
                value={teamPrefix}
                onChange={(e) => setTeamPrefix(e.target.value)}
                placeholder="Team"
                className={INPUT_CLASS}
              />
            </div>
          </>
        )}

        <div className="space-y-1">
          <label htmlFor="pc2-exp-sb-account" className="block font-term text-sm uppercase text-ink/75">
            WTI Scoreboard Account
          </label>
          <input
            id="pc2-exp-sb-account"
            type="text"
            value={scoreboardAccount}
            onChange={(e) => setScoreboardAccount(e.target.value)}
            placeholder="scoreboard2"
            className={INPUT_CLASS}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="pc2-exp-sb-password" className="block font-term text-sm uppercase text-ink/75">
            WTI Scoreboard Password
          </label>
          <input
            id="pc2-exp-sb-password"
            type="password"
            value={scoreboardPassword}
            onChange={(e) => setScoreboardPassword(e.target.value)}
            placeholder="Defaults to account name if blank"
            autoComplete="off"
            className={INPUT_CLASS}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="pc2-exp-judge-count" className="block font-term text-sm uppercase text-ink/75">
            Judge Accounts
          </label>
          <input
            id="pc2-exp-judge-count"
            type="number"
            min={0}
            max={20}
            value={judgeCountInput}
            onChange={(e) => setJudgeCountInput(e.target.value)}
            onBlur={() => setJudgeCountInput(String(clampInt(judgeCountInput, 0, 20, 1)))}
            className={INPUT_CLASS}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="pc2-exp-judge-password" className="block font-term text-sm uppercase text-ink/75">
            Judge Password
          </label>
          <input
            id="pc2-exp-judge-password"
            type="password"
            value={judgePassword}
            onChange={(e) => setJudgePassword(e.target.value)}
            placeholder="Defaults to judge1..judgeN if blank"
            autoComplete="off"
            className={INPUT_CLASS}
          />
        </div>
      </div>

      {error && (
        <p role="alert" className="font-term text-base text-signal">
          &gt; {error}
        </p>
      )}

      {source === "contest" && hasArenaContests ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleArenaExport("accounts")}
            className="btn btn-ghost text-xs"
          >
            {busy === "accounts" ? "GENERATING…" : "DOWNLOAD accounts.tsv"}
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleArenaExport("cdp")}
            className="btn btn-primary text-xs"
          >
            {busy === "cdp" ? "PACKAGING…" : "DOWNLOAD PC² CDP (.zip)"}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => generateStandalone(true)} className="btn btn-primary text-xs">
              GENERATE WITH RANDOM PASSWORDS
            </button>
            <button type="button" onClick={() => generateStandalone(false)} className="btn btn-ghost text-xs">
              GENERATE WITH SIMPLE PASSWORDS
            </button>
          </div>

          {standaloneTsv && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="pc2-tsv-editor" className="font-pixel text-[9px] tracking-wider text-title">
                  PREVIEW &amp; EDIT · accounts.tsv
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={handleCopyTsv} className="btn btn-ghost text-xs">
                    {copied ? "COPIED ✓" : "COPY TSV"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(new Blob([standaloneTsv], { type: "text/tab-separated-values;charset=utf-8" }), "accounts.tsv")
                    }
                    className="btn btn-primary text-xs"
                  >
                    DOWNLOAD accounts.tsv
                  </button>
                </div>
              </div>
              <textarea
                id="pc2-tsv-editor"
                rows={10}
                spellCheck={false}
                value={standaloneTsv}
                onChange={(e) => {
                  setStandaloneTsv(e.target.value);
                  setCopied(false);
                  setError(null);
                }}
                className="w-full resize-y border-[3px] border-control bg-console p-3 font-mono text-xs leading-relaxed text-phosphor focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
