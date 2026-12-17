"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatRoomCode, normalizeRoomCode } from "@/lib/icpc-judge-invite-utils";

export type InitialPendingRequestView = {
  status: "pending" | "approved" | "denied" | "revoked" | "expired";
  mode: "google" | "lab_pass";
  displayName: string;
  email: string | null;
  pairingCode: string;
  grantDomjudge: boolean;
  decidedByName: string | null;
};

const ERROR_MESSAGES: Record<string, string> = {
  invalid: "This judge invite link or room code is invalid, disabled, or expired. Ask the organizer for the latest code.",
  passcode: "Incorrect judge room passcode. Double-check with the organizer and try again.",
  closed: "Judge onboarding is closed because this contest has been archived.",
  contestant:
    "Your account is registered on a competing team in this contest, so judge self-onboarding is blocked. Ask a contest admin directly if you are organizing instead.",
  account: "This Arena account cannot be assigned as contest staff. Please use your regular account.",
  domain:
    "External (non-@std.psut.edu.jo) accounts are disabled on this invite link. Ask the contest admin to enable External Alumni/Faculty Guests or use a Lab PC Temporary Pass.",
  google: "Google sign-in did not finish. Please try again.",
  setup: "Google sign-in is not configured on this server yet. Use a Lab PC Temporary Pass instead.",
  rate_limit: "Too many attempts from this device. Please wait a few minutes and try again.",
};

export function JoinJudgeClient({
  contest,
  inviteMeta,
  initialLinkCode,
  initialRoomCode,
  linkCodeVerified,
  signedInUser,
  alreadyJudge,
  hasActiveLabSeat,
  initialError,
  initialPendingRequest,
}: {
  contest: {
    slug: string;
    shortCode: string;
    title: string;
    status: string;
  };
  inviteMeta: {
    active: boolean;
    hasPasscode: boolean;
    allowLabPass: boolean;
    allowExternalGuests: boolean;
    allowJudgeApprovals: boolean;
    grantDomjudge: boolean;
  };
  initialLinkCode: string;
  initialRoomCode: string;
  linkCodeVerified: boolean;
  signedInUser: { name: string; email: string } | null;
  alreadyJudge: boolean;
  hasActiveLabSeat: boolean;
  initialError: string | null;
  initialPendingRequest: InitialPendingRequestView | null;
}) {
  const defaultTab: "google" | "lab_pass" =
    !signedInUser && !linkCodeVerified && inviteMeta.allowLabPass ? "lab_pass" : "google";
  const [tab, setTab] = useState<"google" | "lab_pass">(defaultTab);
  const [roomCode, setRoomCode] = useState(() => formatRoomCode(initialRoomCode));
  const [passcode, setPasscode] = useState("");
  const [showPasscode, setShowPasscode] = useState(false);
  const [labName, setLabName] = useState("");
  const [busy, setBusy] = useState(false);
  const [submittingGoogle, setSubmittingGoogle] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const [pollErrorCount, setPollErrorCount] = useState(0);
  const [redeeming, setRedeeming] = useState(false);
  const [error, setError] = useState<string | null>(
    initialError ? (ERROR_MESSAGES[initialError] ?? initialError) : null,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingReq, setPendingReq] = useState<InitialPendingRequestView | null>(initialPendingRequest);

  const redeemingRef = useRef(false);
  const googleTabRef = useRef<HTMLButtonElement | null>(null);
  const labTabRef = useRef<HTMLButtonElement | null>(null);
  const judgeHref = `/icpc/${encodeURIComponent(contest.slug)}/judge`;

  const redeemApprovedRequest = useCallback(async () => {
    if (redeemingRef.current) return;
    redeemingRef.current = true;
    setRedeeming(true);
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(contest.slug)}/judge-request/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: true; redirectTo: string }
        | { ok: false; error?: string }
        | null;
      if (res.ok && data?.ok) {
        window.location.assign(data.redirectTo);
        return;
      }
      setError((data && !data.ok && data.error) || "Approval succeeded, but session activation failed. Please refresh.");
      redeemingRef.current = false;
      setRedeeming(false);
    } catch {
      setError("Network error while opening Judge Console. Click below to retry.");
      redeemingRef.current = false;
      setRedeeming(false);
    }
  }, [contest.slug]);

  const checkPendingStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(contest.slug)}/judge-request/status`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setPollErrorCount((c) => c + 1);
        return;
      }
      const data = (await res.json().catch(() => null)) as
        | {
            ok: true;
            hasRequest: boolean;
            status?: InitialPendingRequestView["status"];
            mode?: "google" | "lab_pass";
            displayName?: string;
            email?: string | null;
            pairingCode?: string;
            grantDomjudge?: boolean;
            decidedByName?: string | null;
          }
        | null;
      if (!data?.ok) {
        setPollErrorCount((c) => c + 1);
        return;
      }
      setPollErrorCount(0);
      if (!data.hasRequest || !data.status) {
        setPendingReq(null);
        setNotice("Your previous judge request is no longer active. You can submit a new request below.");
        return;
      }
      setPendingReq((prev) => ({
        status: data.status!,
        mode: data.mode ?? prev?.mode ?? "lab_pass",
        displayName: data.displayName ?? prev?.displayName ?? "Judge",
        email: data.email ?? prev?.email ?? null,
        pairingCode: data.pairingCode ?? prev?.pairingCode ?? "",
        grantDomjudge: Boolean(data.grantDomjudge),
        decidedByName: data.decidedByName ?? null,
      }));
    } catch {
      setPollErrorCount((c) => c + 1);
    }
  }, [contest.slug]);

  // Auto-redeem if the page loaded with an already-approved request cookie.
  useEffect(() => {
    if (pendingReq?.status === "approved") {
      const t = setTimeout(() => {
        void redeemApprovedRequest();
      }, 0);
      return () => clearTimeout(t);
    }
  }, [pendingReq?.status, redeemApprovedRequest]);

  // Live poll every 2.5s while waiting for organizer approval.
  const pendingStatus = pendingReq?.status ?? null;
  useEffect(() => {
    if (pendingStatus !== "pending") return;
    let cancelled = false;
    const tick = async () => {
      if (cancelled) return;
      await checkPendingStatus();
    };
    const interval = setInterval(() => void tick(), 2500);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [pendingStatus, checkPendingStatus]);

  async function handleCancelRequest(isTerminalReset = false) {
    if (canceling) return;
    setCanceling(true);
    setError(null);
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(contest.slug)}/judge-request/status`, {
        method: "DELETE",
        cache: "no-store",
      });
      if (!res.ok && !isTerminalReset) {
        setError("Could not cancel your pending request. Please try again.");
        return;
      }
      setPendingReq(null);
      setPollErrorCount(0);
      setNotice(isTerminalReset ? null : "Request canceled. You can submit a fresh request below.");
    } catch {
      if (isTerminalReset) {
        setPendingReq(null);
        setNotice(null);
      } else {
        setError("Network error while canceling request. Please try again.");
      }
    } finally {
      setCanceling(false);
    }
  }

  async function handleManualCheck() {
    if (checkingNow) return;
    setCheckingNow(true);
    try {
      await checkPendingStatus();
    } finally {
      setCheckingNow(false);
    }
  }

  const normalizedRoom = normalizeRoomCode(roomCode);
  const missingRoom = !linkCodeVerified && normalizedRoom.length < 6;
  const missingPasscode = inviteMeta.hasPasscode && !passcode.trim();
  const gateReady = !missingRoom && !missingPasscode;

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (!inviteMeta.allowLabPass) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const next: "google" | "lab_pass" =
        e.key === "Home" ? "google" : e.key === "End" ? "lab_pass" : tab === "google" ? "lab_pass" : "google";
      setTab(next);
      setError(null);
      (next === "google" ? googleTabRef : labTabRef).current?.focus();
    }
  }

  async function startGoogleOAuthFlow() {
    if (submittingGoogle || busy) return;
    if (missingRoom) {
      setError("Enter the 6-character Judge Room Code first.");
      return;
    }
    if (missingPasscode) {
      setError("Enter the Judge Room Passcode required by the organizer.");
      return;
    }

    setSubmittingGoogle(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/icpc/${encodeURIComponent(contest.slug)}/join-judge/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: linkCodeVerified ? initialLinkCode : undefined,
          roomCode: !linkCodeVerified ? normalizedRoom : undefined,
          passcode: inviteMeta.hasPasscode ? passcode.trim() : undefined,
        }),
        cache: "no-store",
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: true; redirectTo: string }
        | { ok: false; error?: string }
        | null;
      if (!res.ok || !data || !data.ok) {
        setError((data && !data.ok && data.error) || "Could not start Google sign-in. Please try again.");
        setSubmittingGoogle(false);
        return;
      }
      window.location.assign(data.redirectTo);
    } catch {
      setError("Network error while starting Google sign-in — please try again.");
      setSubmittingGoogle(false);
    }
  }

  async function submitJsonRequest(mode: "lab_pass" | "google") {
    if (busy) return;
    if (missingRoom) {
      setError("Enter the 6-character Judge Room Code first.");
      return;
    }
    if (missingPasscode) {
      setError("Enter the Judge Room Passcode required by the organizer.");
      return;
    }
    if (mode === "lab_pass" && labName.trim().length < 2) {
      setError("Enter your name (at least 2 characters) so organizers can verify you.");
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(contest.slug)}/judge-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          code: linkCodeVerified ? initialLinkCode : undefined,
          roomCode: !linkCodeVerified ? normalizedRoom : undefined,
          passcode: inviteMeta.hasPasscode ? passcode.trim() : undefined,
          displayName: mode === "lab_pass" ? labName.trim() : undefined,
        }),
        cache: "no-store",
      });
      const data = (await res.json().catch(() => null)) as
        | {
            ok: true;
            alreadyJudge?: boolean;
            redirectTo?: string;
            request?: {
              status: InitialPendingRequestView["status"];
              mode: "google" | "lab_pass";
              displayName: string;
              email: string | null;
              pairingCode: string;
              grantDomjudge: boolean;
              decidedByName: string | null;
            };
          }
        | { ok: false; error?: string }
        | null;

      if (!res.ok || !data || !data.ok) {
        setError((data && !data.ok && data.error) || "Could not submit judge request.");
        return;
      }

      if (data.alreadyJudge && data.redirectTo) {
        window.location.assign(data.redirectTo);
        return;
      }

      if (data.request) {
        setPollErrorCount(0);
        setPendingReq({
          status: data.request.status,
          mode: data.request.mode,
          displayName: data.request.displayName,
          email: data.request.email,
          pairingCode: data.request.pairingCode,
          grantDomjudge: data.request.grantDomjudge,
          decidedByName: data.request.decidedByName,
        });
      }
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  // Waiting / Approval Outcome screen (rendered BEFORE alreadyJudge/hasActiveLabSeat so an
  // external guest who clicked "Use a different Google account" on a shared browser always sees their pairing code).
  if (pendingReq) {
    const spacedPairing = pendingReq.pairingCode.split("").join(" ");
    return (
      <div aria-live="polite" className="space-y-5">
        {pendingReq.status === "pending" && (
          <>
            <div className="border-2 border-acm bg-acm/10 p-5 text-center space-y-3">
              <div className="inline-flex items-center gap-2 border border-acm/50 bg-panel px-2.5 py-1 font-mono text-[11px] font-bold uppercase text-acm-dark">
                <span className="h-2 w-2 rounded-full bg-acm animate-pulse" />
                Waiting for Organizer Approval
              </div>

              <div className="space-y-1">
                <p className="font-mono text-[11px] font-bold uppercase text-ink/70">
                  Your Verification Code
                </p>
                <div
                  aria-label={`Verification code ${pendingReq.pairingCode}`}
                  className="inline-block border-2 border-line bg-panel px-5 py-2.5 font-mono text-3xl font-bold tracking-[0.25em] text-title shadow-[3px_3px_0_0_var(--color-shadow)]"
                >
                  {spacedPairing}
                </div>
              </div>

              <p className="font-term text-sm text-ink/80">
                Show or read code <strong className="font-mono">{pendingReq.pairingCode}</strong> to a{" "}
                {inviteMeta.allowJudgeApprovals ? "Contest Admin or Judge" : "Contest Admin"}. This page will open the
                Judge Console automatically the moment you&apos;re approved.
              </p>
            </div>

            {pollErrorCount >= 2 && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber-500/80 bg-amber-500/15 px-3.5 py-2.5 font-mono text-xs text-amber-950 dark:text-amber-200"
              >
                <span>Connection interrupted while checking approval status.</span>
                <button
                  type="button"
                  disabled={checkingNow}
                  onClick={() => void handleManualCheck()}
                  className="border border-line bg-panel px-2.5 py-1 font-bold uppercase text-ink hover:border-acm disabled:opacity-50"
                >
                  {checkingNow ? "Checking…" : "Check now"}
                </button>
              </div>
            )}

            <div className="border border-line/35 bg-surface px-4 py-3 space-y-1 font-mono text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ink/70">Applicant</span>
                <span className="font-bold text-title">{pendingReq.displayName}</span>
              </div>
              {pendingReq.email && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-ink/70">Google Account</span>
                  <span className="text-ink">{pendingReq.email}</span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ink/70">Access Type</span>
                <span className="text-ink">
                  {pendingReq.mode === "lab_pass"
                    ? "Lab PC Temporary Pass (Arena Console)"
                    : pendingReq.grantDomjudge
                      ? "Arena Judge Console + DOMjudge"
                      : "Arena Judge Console"}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={checkingNow}
                onClick={() => void handleManualCheck()}
                className="border border-line/50 bg-surface px-3 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line disabled:opacity-50"
              >
                {checkingNow ? "Checking…" : "Check status"}
              </button>
              <button
                type="button"
                disabled={canceling}
                onClick={() => void handleCancelRequest(false)}
                className="border border-signal/60 bg-surface px-3 py-1.5 font-mono text-xs font-bold uppercase text-signal hover:bg-signal/10 disabled:opacity-50"
              >
                {canceling ? "Canceling…" : "Cancel & start over"}
              </button>
            </div>
          </>
        )}

        {pendingReq.status === "approved" && (
          <div className="border-2 border-emerald-600/70 bg-emerald-500/10 p-5 text-center space-y-3">
            <p className="font-mono text-xs font-bold uppercase text-emerald-800 dark:text-emerald-300">
              ✓ APPROVED{pendingReq.decidedByName ? ` BY ${pendingReq.decidedByName.toUpperCase()}` : ""}
            </p>
            <p className="font-term text-base text-ink/85">
              {redeeming ? "Activating your Judge Console session…" : "Your judge access is ready!"}
            </p>
            <button
              type="button"
              disabled={redeeming}
              onClick={() => void redeemApprovedRequest()}
              className="inline-flex w-full items-center justify-center border-2 border-line bg-acm px-4 py-3 font-mono text-sm font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90 disabled:opacity-50"
            >
              {redeeming ? "OPENING CONSOLE…" : "ENTER JUDGE CONSOLE →"}
            </button>
          </div>
        )}

        {(pendingReq.status === "denied" || pendingReq.status === "revoked" || pendingReq.status === "expired") && (
          <div role="alert" className="border-2 border-signal bg-signal/10 p-5 space-y-3">
            <p className="font-mono text-xs font-bold uppercase text-signal">
              {pendingReq.status === "denied"
                ? "REQUEST DENIED"
                : pendingReq.status === "revoked"
                  ? "PASS REVOKED"
                  : "REQUEST EXPIRED"}
            </p>
            <p className="font-term text-sm text-ink/85">
              {pendingReq.status === "denied"
                ? "An organizer denied this judge request. Check with the contest admin if this was a mistake."
                : pendingReq.status === "revoked"
                  ? "This judge pass was revoked by an organizer."
                  : "This request expired before it was approved or activated."}
            </p>
            <button
              type="button"
              disabled={canceling}
              onClick={() => void handleCancelRequest(true)}
              className="btn btn-ghost w-full text-xs disabled:opacity-50"
            >
              {canceling ? "RESETTING…" : "← REQUEST AGAIN"}
            </button>
          </div>
        )}

        {error && (
          <div role="alert" className="border-2 border-signal bg-signal/10 px-3.5 py-2.5 font-mono text-xs text-signal">
            {error}
          </div>
        )}
      </div>
    );
  }

  // Already has active access
  if (alreadyJudge || hasActiveLabSeat) {
    return (
      <div className="space-y-4">
        <div className="border-2 border-emerald-600/70 bg-emerald-500/10 p-4 space-y-1.5">
          <p className="font-mono text-xs font-bold uppercase text-emerald-800 dark:text-emerald-300">
            ✓ JUDGE ACCESS ACTIVE
          </p>
          <p className="font-term text-sm text-ink/85">
            {alreadyJudge
              ? "Your Arena account already has Judge Console access for this contest."
              : "This browser holds an active Lab PC Temporary Judge Pass for this contest."}
          </p>
        </div>
        <Link
          href={judgeHref}
          className="inline-flex w-full items-center justify-center border-2 border-line bg-acm px-4 py-3 font-mono text-sm font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90"
        >
          OPEN JUDGE CONSOLE →
        </Link>
      </div>
    );
  }

  // Invite disabled or expired
  if (!inviteMeta.active) {
    return (
      <div className="border-2 border-signal bg-signal/10 p-5 space-y-3">
        <p className="font-mono text-xs font-bold uppercase text-signal">JUDGE INVITE NOT ACTIVE</p>
        <p className="font-term text-sm text-ink/85">
          Judge onboarding is currently disabled or expired for this contest. Ask a Contest Admin to enable the Judge
          Onboarding invite in Admin Studio → Roles &amp; Notifications.
        </p>
        <Link href={`/icpc/${encodeURIComponent(contest.slug)}`} className="btn btn-ghost inline-flex text-xs">
          OPEN CONTEST HUB →
        </Link>
      </div>
    );
  }

  const gateHint = missingRoom && missingPasscode
    ? "Enter the 6-character Judge Room Code and Room Passcode above to continue."
    : missingRoom
      ? "Enter the 6-character Judge Room Code above to continue."
      : missingPasscode
        ? "Enter the Room Passcode above to continue."
        : null;

  return (
    <div className="space-y-5">
      {notice && (
        <div role="status" className="border-2 border-line/50 bg-surface px-3.5 py-2.5 font-mono text-xs text-ink">
          {notice}
        </div>
      )}

      {error && (
        <div role="alert" className="border-2 border-signal bg-signal/10 px-3.5 py-2.5 font-mono text-xs text-signal">
          {error}
        </div>
      )}

      {/* Layer 1: Room Access Gate (Direct Link verified OR Room Code + Optional Passcode) */}
      <div className="border-2 border-line/40 bg-surface/70 p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] font-bold uppercase text-ink/80">
            1. Room Verification Gate
          </span>
          {linkCodeVerified && (
            <span className="border border-emerald-600/60 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-emerald-800 dark:text-emerald-300">
              ✓ Invite Link Verified
            </span>
          )}
        </div>

        {!linkCodeVerified && (
          <div className="space-y-1">
            <label htmlFor="join-room-code" className="block font-mono text-[11px] font-bold uppercase text-ink/75">
              Judge Room Code
            </label>
            <input
              id="join-room-code"
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              value={roomCode}
              onChange={(e) => {
                setRoomCode(formatRoomCode(e.target.value));
                if (error) setError(null);
              }}
              placeholder="7K4-M9P"
              maxLength={20}
              className="w-full border-2 border-line bg-panel px-3 py-2 font-mono text-base font-bold tracking-[0.18em] text-title uppercase focus:border-acm focus:outline-none"
            />
          </div>
        )}

        {inviteMeta.hasPasscode && (
          <div className="space-y-1">
            <label htmlFor="join-passcode" className="block font-mono text-[11px] font-bold uppercase text-ink/75">
              Room Passcode (Required)
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="join-passcode"
                type={showPasscode ? "text" : "password"}
                autoComplete="off"
                value={passcode}
                onChange={(e) => {
                  setPasscode(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Enter organizer passcode"
                className="min-w-48 flex-1 border-2 border-line bg-panel px-3 py-2 font-mono text-xs text-ink focus:border-acm focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPasscode((v) => !v)}
                className="shrink-0 min-h-9 border-2 border-line/50 bg-panel px-2.5 py-2 font-mono text-[11px] font-bold text-ink hover:border-line"
                aria-label={showPasscode ? "Hide passcode" : "Show passcode"}
              >
                {showPasscode ? "HIDE" : "SHOW"}
              </button>
            </div>
            <p className="font-term text-xs text-ink/65">
              Ask the organizer in the judge room for the spoken passcode.
            </p>
          </div>
        )}
      </div>

      {/* Layer 2: Dual-path onboarding selector */}
      <div className="space-y-3">
        <span className="block font-mono text-[11px] font-bold uppercase text-ink/80">
          {inviteMeta.allowLabPass ? "2. Choose How You\u2019re Joining" : "2. Sign In with Google"}
        </span>

        {inviteMeta.allowLabPass && (
          <div role="tablist" aria-label="Judge onboarding method" className="grid grid-cols-2 gap-2">
            <button
              ref={googleTabRef}
              id="tab-google"
              type="button"
              role="tab"
              tabIndex={tab === "google" ? 0 : -1}
              aria-selected={tab === "google"}
              aria-controls="panel-google"
              onKeyDown={handleTabKeyDown}
              onClick={() => {
                setTab("google");
                setError(null);
              }}
              className={`border-2 px-3 py-2.5 text-left transition-colors ${
                tab === "google"
                  ? "border-line bg-acm/15 text-title shadow-[2px_2px_0_0_var(--color-shadow)]"
                  : "border-line/35 bg-surface text-ink/80 hover:border-line"
              }`}
            >
              <div className="font-mono text-xs font-bold">🔐 Google Sign-In</div>
              <div className="mt-0.5 font-term text-xs text-ink/70">
                Laptops, alumni &amp; DOMjudge
              </div>
            </button>
            <button
              ref={labTabRef}
              id="tab-lab_pass"
              type="button"
              role="tab"
              tabIndex={tab === "lab_pass" ? 0 : -1}
              aria-selected={tab === "lab_pass"}
              aria-controls="panel-lab_pass"
              onKeyDown={handleTabKeyDown}
              onClick={() => {
                setTab("lab_pass");
                setError(null);
              }}
              className={`border-2 px-3 py-2.5 text-left transition-colors ${
                tab === "lab_pass"
                  ? "border-line bg-acm/15 text-title shadow-[2px_2px_0_0_var(--color-shadow)]"
                  : "border-line/35 bg-surface text-ink/80 hover:border-line"
              }`}
            >
              <div className="font-mono text-xs font-bold">🖥️ Lab PC Pass</div>
              <div className="mt-0.5 font-term text-xs text-ink/70">
                Shared PC · no Google login
              </div>
            </button>
          </div>
        )}

        {tab === "google" ? (
          <div
            id="panel-google"
            role={inviteMeta.allowLabPass ? "tabpanel" : undefined}
            aria-labelledby={inviteMeta.allowLabPass ? "tab-google" : undefined}
            className="border-2 border-line/40 bg-panel p-4 space-y-3.5"
          >
            <div className="space-y-1.5">
              <p className="font-term text-sm text-ink/85">
                Sign in with your Google account (PSUT students
                {inviteMeta.allowExternalGuests ? ", alumni, or external faculty/guest judges" : ""}).{" "}
                {inviteMeta.allowJudgeApprovals
                  ? "A Contest Admin or Judge"
                  : "A Contest Admin"}{" "}
                will verify and approve your request before granting access.
              </p>
              {inviteMeta.grantDomjudge && (
                <p className="inline-block border border-acm/50 bg-acm/10 px-2 py-0.5 font-mono text-[11px] font-bold text-acm-dark">
                  ✓ This link can also unlock DOMjudge (judge.psutacm.com) on admin approval
                </p>
              )}
            </div>

            {signedInUser ? (
              <div className="space-y-2.5">
                <div className="border border-line/35 bg-surface px-3 py-2 font-mono text-xs">
                  <span className="text-ink/65">Signed in as </span>
                  <strong className="text-title">{signedInUser.name}</strong>{" "}
                  <span className="text-ink/70">({signedInUser.email})</span>
                </div>
                <button
                  type="button"
                  disabled={busy || submittingGoogle || !gateReady}
                  onClick={() => void submitJsonRequest("google")}
                  className="inline-flex w-full items-center justify-center border-2 border-line bg-acm px-4 py-3 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy ? "SENDING REQUEST…" : `⚖️ REQUEST JUDGE ACCESS AS ${signedInUser.name.toUpperCase()}`}
                </button>
                {gateHint && <p className="font-term text-xs text-ink/70">{gateHint}</p>}
                <div className="text-center">
                  <button
                    type="button"
                    disabled={!gateReady || submittingGoogle || busy}
                    onClick={() => void startGoogleOAuthFlow()}
                    className="font-mono text-[11px] font-bold text-ink/75 hover:text-acm-dark hover:underline disabled:opacity-40"
                  >
                    {submittingGoogle ? "Redirecting to Google…" : "Use a different Google account instead →"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={!gateReady || submittingGoogle}
                  onClick={() => void startGoogleOAuthFlow()}
                  className="inline-flex w-full items-center justify-center border-2 border-line bg-acm px-4 py-3 font-mono text-sm font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submittingGoogle ? "REDIRECTING TO GOOGLE…" : "▶ CONTINUE WITH GOOGLE"}
                </button>
                {gateHint && <p className="font-term text-xs text-ink/70">{gateHint}</p>}
              </div>
            )}
          </div>
        ) : (
          <form
            id="panel-lab_pass"
            role="tabpanel"
            aria-labelledby="tab-lab_pass"
            onSubmit={(e) => {
              e.preventDefault();
              void submitJsonRequest("lab_pass");
            }}
            className="border-2 border-line/40 bg-panel p-4 space-y-3.5"
          >
            <p className="font-term text-sm text-ink/85">
              Best for shared lab computers. No personal Google account is signed in — this creates a temporary pass
              strictly scoped to this contest&apos;s Judge Console that expires automatically after the contest.
            </p>
            {inviteMeta.grantDomjudge && (
              <p className="border border-amber-500/60 bg-amber-500/10 px-2.5 py-1.5 font-mono text-[11px] text-amber-900 dark:text-amber-200">
                Note: Temporary Lab PC passes open Arena&apos;s Judge Console only. Use Google Sign-In if you also need
                direct DOMjudge access.
              </p>
            )}
            <div className="space-y-1">
              <label htmlFor="lab-judge-name" className="block font-mono text-[11px] font-bold uppercase text-ink/75">
                Your Name (shown to organizers &amp; judges)
              </label>
              <input
                id="lab-judge-name"
                type="text"
                autoComplete="name"
                value={labName}
                onChange={(e) => {
                  setLabName(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="e.g. Dr. Tareq or Zaid (Alumni)"
                maxLength={60}
                className="w-full border-2 border-line bg-surface px-3 py-2.5 font-term text-base text-ink focus:border-acm focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !gateReady || labName.trim().length < 2}
              className="inline-flex w-full items-center justify-center border-2 border-line bg-acm px-4 py-3 font-mono text-sm font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "SENDING REQUEST…" : "🖥️ REQUEST LAB PC JUDGE PASS"}
            </button>
            {gateHint && <p className="font-term text-xs text-ink/70">{gateHint}</p>}
          </form>
        )}
      </div>
    </div>
  );
}
