"use client";

import { useState } from "react";
import { Button, Card, Inset } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";

const SECTIONS = [
  {
    id: "student",
    title: "For Students (Self-Coach or 1:1)",
    items: [
      { icon: "⚡", title: "Coach yourself immediately", detail: "Open your own workspace anytime — set HIIT, TLE, rating, streak, or solve goals, blocks, and study timers without waiting." },
      { icon: "🎯", title: "Or get paired with a coach", detail: "Join the pool with a short note, star coaches you'd like, and accept an offer. Your active self-goals carry over automatically." },
      { icon: "✨", title: "Keep personal goals even when coached", detail: "Add your own Self goals and extra practice items alongside your coach's plan — they never trigger coach overdue alerts." },
    ],
  },
  {
    id: "team",
    title: "For Competition Teams",
    items: [
      { icon: "👥", title: "Self-coached out of the box", detail: "Every team member can add team goals (HIIT, virtuals, filtered solves), practice sets, shared IDE rooms, and team playbook notes." },
      { icon: "🏊", title: "Team Coaching Pool", detail: "Team captains can join the pool, star coaches who accept teams, and accept an offer — with optional opt-in 1:1 teammate linking." },
    ],
  },
  {
    id: "coach",
    title: "For Coaches",
    items: [
      { icon: "⚙", title: "One approval, flexible modes", detail: "Set one shared slot cap (1 student = 1 slot, 1 team = 1 slot) and toggle 1:1 students and/or teams from Settings." },
      { icon: "📋", title: "One roster & one pool", detail: "Track all trainees and teams side by side, browse both students and teams in Pool, and jump between workspaces with the Switcher." },
    ],
  },
] as const;

/**
 * Quiet `? How it works` header trigger that opens an uncrowded modal overview
 * (replaces the bulky inline guide box at the bottom of /coach).
 */
export function CoachHelpDialog({ defaultSection = "student" }: { defaultSection?: "student" | "team" | "coach" }) {
  const [open, setOpen] = useState(false);
  const ordered = [
    ...SECTIONS.filter((s) => s.id === defaultSection),
    ...SECTIONS.filter((s) => s.id !== defaultSection),
  ];

  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>
        ? How it works
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="How PXL Coaching Works"
        size="lg"
        footer={
          <Button type="button" variant="primary" size="sm" onClick={() => setOpen(false)}>
            Got it
          </Button>
        }
      >
        <div className="space-y-5">
          {ordered.map((sec) => (
            <section key={sec.id} className="space-y-2.5">
              <h3 className="font-mono text-xs font-bold uppercase tracking-wide text-title">{sec.title}</h3>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {sec.items.map((item) => (
                  <Card key={item.title} padding="sm" className="flex items-start gap-2.5">
                    <span
                      aria-hidden
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-[2px] border border-line-soft bg-panel text-sm"
                    >
                      {item.icon}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-title">{item.title}</p>
                      <p className="mt-0.5 text-xs text-ink/75">{item.detail}</p>
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          ))}
          <Inset tone="info" className="text-xs">
            Tip: Every workspace shares the same 5 tabs — <strong>Next · Plan · Targets · Progress · Notes</strong>.
          </Inset>
        </div>
      </Dialog>
    </>
  );
}
