"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Pxl } from "@/components/Pxl";
import type { Language } from "@/lib/ide";
import { PXL_HEARTS, PXL_LIMITS, type PxlMode, type PxlTurn } from "@/lib/pxl-core";

// The Ask PXL panel in the IDE: a short chat with PXL about your code. The
// Explain / Ask PXL why / Explain selection buttons elsewhere in the IDE send
// their question here through `request`.

export type PxlAsk = {
  mode: Exclude<PxlMode, "chat">;
  label: string;
  diagnostic?: { line: number; message: string };
  test?: { input: string; expected: string; got: string; verdict: string; stderr?: string };
  selection?: string;
  n: number;
};

type Message = { role: "user" | "assistant" | "error"; text: string; sig?: string };

/** Answers are plain text with `code` and ``` blocks; render just that (no HTML from the model). */
function PxlText({ text }: { text: string }) {
  const parts = text.split(/```[a-zA-Z+]*\n?/);
  return (
    <div className="space-y-2">
      {parts.map((part, i) =>
        i % 2 ? (
          <pre key={i} className="overflow-x-auto border-2 border-line bg-console p-2 font-mono text-xs text-phosphor">
            {part.trimEnd()}
          </pre>
        ) : (
          part
            .split(/\n{2,}/)
            .filter((p) => p.trim())
            .map((p, j) => (
              <p key={`${i}-${j}`} className="whitespace-pre-wrap">
                {p.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((s, k) =>
                  s.startsWith("`") && s.endsWith("`") && s.length > 1 ? (
                    <code key={k} className="bg-ink/10 px-1 font-mono text-[0.9em]">
                      {s.slice(1, -1)}
                    </code>
                  ) : s.startsWith("**") && s.endsWith("**") && s.length > 3 ? (
                    <strong key={k}>{s.slice(2, -2)}</strong>
                  ) : (
                    s
                  ),
                )}
              </p>
            ))
        ),
      )}
    </div>
  );
}

function HeartsRow({ hearts, nextAt }: { hearts: number; nextAt: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!nextAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [nextAt]);
  const wait = nextAt ? Math.max(0, Math.ceil((nextAt - now) / 1000)) : 0;
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      <span aria-hidden className="tracking-tight text-signal">
        {"♥".repeat(hearts)}
        <span className="text-ink/25">{"♥".repeat(Math.max(0, PXL_HEARTS - hearts))}</span>
      </span>
      <span className="sr-only">
        {hearts} of {PXL_HEARTS} hearts
      </span>
      <span className="text-ink/75">
        {hearts}/{PXL_HEARTS}
        {wait > 0 ? ` · next in ${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, "0")}` : ""}
      </span>
    </p>
  );
}

export function AskPxl({ fileId, language, code, request }: { fileId: string; language: Language; code: string; request: PxlAsk | null }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ hearts: number; nextAt: number | null; lock: string | null } | null>(null);
  const lastRequest = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const codeRef = useRef(code);
  useEffect(() => {
    codeRef.current = code;
  }, [code]);

  const refresh = useCallback(() => {
    fetch(`/api/pxl?fileId=${fileId}`)
      .then((r) => r.json())
      .then((d) => d.ok && setStatus({ hearts: d.hearts, nextAt: d.nextAt, lock: d.lock }))
      .catch(() => {});
  }, [fileId]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  // A heart coming back can unlock the input again.
  useEffect(() => {
    if (!status?.nextAt) return;
    const t = setTimeout(refresh, Math.max(1000, status.nextAt - Date.now() + 500));
    return () => clearTimeout(t);
  }, [status, refresh]);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  const send = useCallback(
    async (mode: PxlMode, shown: string, extra: Record<string, unknown>) => {
      if (busy) return;
      const history: PxlTurn[] = messages
        .filter((m): m is Message & { role: "user" | "assistant" } => m.role !== "error")
        .slice(-PXL_LIMITS.history)
        .map((m) => ({ role: m.role, text: m.text, sig: m.sig }));
      setMessages((m) => [...m, { role: "user", text: shown }]);
      setBusy(true);
      try {
        const res = await fetch("/api/pxl", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ fileId, mode, language, code: codeRef.current.slice(0, PXL_LIMITS.code), history: mode === "chat" ? history : [], ...extra }),
        });
        const d = await res.json().catch(() => ({ ok: false, error: "PXL didn't answer. Try again." }));
        if (d.ok) {
          setMessages((m) => [...m, { role: "assistant", text: d.text, sig: d.sig }]);
          setStatus((s) => ({ hearts: d.hearts, nextAt: d.nextAt, lock: s?.lock ?? null }));
        } else {
          setMessages((m) => [...m, { role: "error", text: d.error }]);
          refresh();
        }
      } catch {
        setMessages((m) => [...m, { role: "error", text: "Couldn't reach PXL. Check your connection." }]);
      } finally {
        setBusy(false);
      }
    },
    [busy, messages, fileId, language, refresh],
  );

  // Questions sent from the rest of the IDE (Explain, Ask PXL why, Explain selection).
  useEffect(() => {
    if (!request || request.n === lastRequest.current) return;
    lastRequest.current = request.n;
    const { mode, label, n: _n, ...extra } = request;
    void _n;
    const t = setTimeout(() => send(mode, label, extra), 0);
    return () => clearTimeout(t);
  }, [request, send]);

  const ask = (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (!q) return;
    setQuestion("");
    send("chat", q, { question: q });
  };

  const empty = status?.hearts === 0;
  const locked = status?.lock ?? null;
  return (
    <section aria-labelledby="pxl-title" className="flex min-h-[24rem] flex-col gap-3 lg:h-full lg:min-h-0">
      <div className="flex items-center gap-3">
        <Pxl size={40} mood={busy ? "think" : "happy"} />
        <div className="min-w-0 flex-1">
          <h2 id="pxl-title" className="font-pixel text-[10px] text-title">
            ASK PXL
          </h2>
          {status && <HeartsRow hearts={status.hearts} nextAt={status.nextAt} />}
        </div>
      </div>
      {locked && (
        <p role="status" className="border-2 border-line bg-amber px-3 py-2 text-sm">
          {locked}
        </p>
      )}

      <div ref={list} aria-live="polite" className="min-h-40 flex-1 space-y-3 overflow-y-auto border-2 border-line bg-surface p-3 text-sm">
        {messages.length === 0 && (
          <div className="space-y-2 text-ink/80">
            <p>
              Hi! I&apos;m PXL. I won&apos;t write your solution, but I&apos;ll help you find it: ask about an error, a failing test or an idea.
            </p>
            <p className="text-xs text-ink/70">
              Tip: press <strong>Ask PXL</strong> on an error or a failing test, or select some code and press <strong>Explain selection</strong>. Each answer
              costs a heart; they refill over time. Your question and code go to Google&apos;s free AI, so leave out anything personal.
            </p>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="ml-6 border-2 border-line bg-sky/50 px-3 py-2">
              <p className="sr-only">You:</p>
              <p className="whitespace-pre-wrap">{m.text}</p>
            </div>
          ) : m.role === "assistant" ? (
            <div key={i} className="flex gap-2">
              <Pxl size={24} mood="happy" animate={false} className="mt-1 shrink-0" />
              <div className="min-w-0 flex-1 border-2 border-line bg-panel px-3 py-2">
                <p className="sr-only">PXL:</p>
                <PxlText text={m.text} />
              </div>
            </div>
          ) : (
            <p key={i} role="alert" className="border-2 border-line bg-amber px-3 py-2">
              {m.text}
            </p>
          ),
        )}
        {busy && (
          <p className="flex items-center gap-2 font-term text-lg text-ink/75">
            PXL is thinking<span className="blink">_</span>
          </p>
        )}
      </div>

      <form onSubmit={ask} className="space-y-2">
        <label htmlFor="pxl-question" className="sr-only">
          Ask PXL a question
        </label>
        <textarea
          id="pxl-question"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          maxLength={PXL_LIMITS.message}
          rows={2}
          disabled={Boolean(locked) || empty}
          placeholder={locked ? "PXL is away right now." : empty ? "Out of hearts: one comes back soon." : "Why does my loop never stop?"}
          className="field text-sm"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-ink/70">Enter sends · Shift+Enter for a new line</span>
          <button className="btn !px-4 !py-2" disabled={busy || Boolean(locked) || empty || !question.trim()}>
            ASK ▶
          </button>
        </div>
      </form>
    </section>
  );
}
