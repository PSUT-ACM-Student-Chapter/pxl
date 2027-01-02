"use client";

import { useRef, useState } from "react";
import { Dialog } from "@pxl/ui/Dialog";
import {
  buildPc2Ini,
  DEFAULT_PC2_INI_FIELDS,
  pc2IniFilename,
  type Pc2IniFields,
  type Pc2IniTarget,
} from "@/lib/pc2-config";

const INPUT_CLASS =
  "w-full border-2 border-control bg-surface px-3 py-2 font-mono text-sm disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2";

export function Pc2ConfigHelper({ filesUrl }: { filesUrl: string | null }) {
  const [target, setTarget] = useState<Pc2IniTarget>("wti");
  const [pendingTarget, setPendingTarget] = useState<Pc2IniTarget | null>(null);
  const [fields, setFields] = useState<Pc2IniFields>(DEFAULT_PC2_INI_FIELDS);
  const [customText, setCustomText] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const generatedIni = buildPc2Ini(target, fields);
  const editorText = customText ?? generatedIni;
  const isCustomEdited = customText !== null;
  const filename = pc2IniFilename(target);
  const configFolderUrl = filesUrl ? `${filesUrl}/files/config/` : null;

  function updateField<K extends keyof Pc2IniFields>(key: K, value: Pc2IniFields[K]) {
    setFields((prev) => ({ ...prev, [key]: value }));
    setCopied(false);
    setError(null);
  }

  function applyTargetSwitch(next: Pc2IniTarget) {
    setTarget(next);
    setCustomText(null);
    setPendingTarget(null);
    setCopied(false);
    setError(null);
  }

  function switchTarget(next: Pc2IniTarget) {
    if (next === target) return;
    if (isCustomEdited) {
      setPendingTarget(next);
      return;
    }
    applyTargetSwitch(next);
  }

  async function handleCopy() {
    setError(null);
    try {
      await navigator.clipboard.writeText(editorText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setError("Could not copy to clipboard — select and copy from the editor below.");
    }
  }

  function handleDownload() {
    const normalized = editorText.replace(/\r\n|\r/g, "\n");
    const blob = new Blob([normalized], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleFileLoad(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.size > 256 * 1024) {
      setError("Config file is too large (max 256 KB).");
      return;
    }
    try {
      const text = (await file.text()).replace(/\r\n|\r/g, "\n");
      setCustomText(text);
      setCopied(false);
    } catch {
      setError("Could not read the selected .ini file.");
    }
  }

  return (
    <div className="space-y-4">
      <Dialog
        open={pendingTarget !== null}
        onClose={() => setPendingTarget(null)}
        size="sm"
        title="Discard manual edits?"
        description="Switching the PC² config target will replace your manual edits in the editor."
        footer={
          <>
            <button type="button" onClick={() => setPendingTarget(null)} className="btn btn-ghost text-xs">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (pendingTarget) applyTargetSwitch(pendingTarget);
              }}
              className="btn text-xs"
            >
              Discard &amp; Switch
            </button>
          </>
        }
      >
        <p className="text-sm text-ink/80">
          Target: <code className="font-mono text-xs">{pendingTarget ? pc2IniFilename(pendingTarget) : ""}</code>
        </p>
      </Dialog>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="PC² config target">
          <button
            type="button"
            aria-pressed={target === "wti"}
            onClick={() => switchTarget("wti")}
            className={target === "wti" ? "btn text-xs" : "btn btn-ghost text-xs"}
          >
            WTI (wti.pc2v9.ini)
          </button>
          <button
            type="button"
            aria-pressed={target === "server"}
            onClick={() => switchTarget("server")}
            className={target === "server" ? "btn text-xs" : "btn btn-ghost text-xs"}
          >
            SERVER (server.pc2v9.ini)
          </button>
        </div>

        {configFolderUrl && (
          <a href={configFolderUrl} target="_blank" rel="noopener noreferrer" className="btn text-xs">
            OPEN /config/ IN PC² FILES ▶
          </a>
        )}
      </div>

      <p className="text-sm text-ink/80">
        Fill the fields below or edit <code className="font-mono text-xs">{filename}</code> directly in the text editor, upload it to{" "}
        <code className="font-mono text-xs">config/{filename}</code> in <strong>PC² Files</strong>, then restart{" "}
        <code className="font-mono text-xs">{target === "wti" ? "pc2-wti" : "pc2-server"}</code> in Coolify. Values stay in your browser and are
        never saved to Arena.
      </p>

      {isCustomEdited && (
        <p className="font-term text-base text-acm-dark">
          &gt; quick-fill fields are paused while manual editor changes are active — click <strong>RESET TO FORM</strong> to re-sync.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="pc2-ini-server" className="block font-term text-sm uppercase text-ink/75">
            Server Address
          </label>
          <input
            id="pc2-ini-server"
            type="text"
            disabled={isCustomEdited}
            value={fields.server}
            onChange={(e) => updateField("server", e.target.value)}
            placeholder="pc2-server:50002"
            className={INPUT_CLASS}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="pc2-ini-port" className="block font-term text-sm uppercase text-ink/75">
            WTI Port
          </label>
          <input
            id="pc2-ini-port"
            type="text"
            disabled={isCustomEdited}
            value={fields.wtiport}
            onChange={(e) => updateField("wtiport", e.target.value)}
            placeholder="8080"
            className={INPUT_CLASS}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="pc2-ini-ws" className="block font-term text-sm uppercase text-ink/75">
            WebSocket Path
          </label>
          <input
            id="pc2-ini-ws"
            type="text"
            disabled={isCustomEdited}
            value={fields.wtiwsName}
            onChange={(e) => updateField("wtiwsName", e.target.value)}
            placeholder="/websocket"
            className={INPUT_CLASS}
          />
        </div>

        {target === "wti" && (
          <>
            <div className="space-y-1">
              <label htmlFor="pc2-ini-sb-account" className="block font-term text-sm uppercase text-ink/75">
                Scoreboard Login
              </label>
              <input
                id="pc2-ini-sb-account"
                type="text"
                disabled={isCustomEdited}
                value={fields.scoreboardAccount}
                onChange={(e) => updateField("scoreboardAccount", e.target.value)}
                placeholder="scoreboard2"
                className={INPUT_CLASS}
              />
              <p className="text-xs text-ink/65">
                Matches <code className="font-mono">scoreboard&lt;Account Id&gt;</code> in PC² Admin (not Display Name).
              </p>
            </div>

            <div className="space-y-1 sm:col-span-2">
              <div className="flex items-center justify-between">
                <label htmlFor="pc2-ini-sb-password" className="block font-term text-sm uppercase text-ink/75">
                  Scoreboard Password
                </label>
                <button
                  type="button"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? "Hide scoreboard password" : "Show scoreboard password"}
                  onClick={() => setShowPassword((v) => !v)}
                  className="font-mono text-xs text-acm-dark underline"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
              <input
                id="pc2-ini-sb-password"
                type={showPassword ? "text" : "password"}
                disabled={isCustomEdited}
                value={fields.scoreboardPassword}
                onChange={(e) => updateField("scoreboardPassword", e.target.value)}
                placeholder="Matches the scoreboard account password in PC² Admin"
                autoComplete="off"
                className={INPUT_CLASS}
              />
            </div>
          </>
        )}
      </div>

      {error && (
        <p role="alert" className="font-term text-base text-signal">
          &gt; {error}
        </p>
      )}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="pc2-ini-editor" className="font-pixel text-[9px] tracking-wider text-title">
              EDITOR · config/{filename}
            </label>
            {isCustomEdited && (
              <span className="border-2 border-line bg-amber px-2 py-0.5 font-pixel text-[8px] text-console">
                MANUAL EDIT
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".ini,.txt,text/plain"
              className="hidden"
              onChange={(e) => {
                void handleFileLoad(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn btn-ghost text-xs"
            >
              LOAD .INI
            </button>
            {isCustomEdited && (
              <button
                type="button"
                onClick={() => {
                  setCustomText(null);
                  setCopied(false);
                  setError(null);
                }}
                className="btn btn-ghost text-xs"
              >
                RESET TO FORM
              </button>
            )}
            <button type="button" onClick={handleCopy} className="btn btn-ghost text-xs">
              {copied ? "COPIED ✓" : "COPY INI"}
            </button>
            <button type="button" onClick={handleDownload} className="btn text-xs">
              DOWNLOAD {filename}
            </button>
          </div>
        </div>
        <textarea
          id="pc2-ini-editor"
          rows={10}
          spellCheck={false}
          value={editorText}
          onChange={(e) => {
            setCustomText(e.target.value);
            setCopied(false);
            setError(null);
          }}
          className="w-full resize-y border-[3px] border-control bg-console p-3 font-mono text-xs leading-relaxed text-phosphor focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
        />
      </div>
    </div>
  );
}
