"use client";

import { useActionState, useState, useTransition } from "react";
import { Badge, Button, Card, Inset } from "@/components/ui";
import { PendingConfirmModal, type PendingConfirm } from "@/components/ConfirmButton";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { useKeptForm } from "@/app/training/forms";
import type { HiitEditorInviteRow, HiitEditorRow, HiitRole } from "@/lib/hiit";
import {
  addEditionEditor,
  createEditorInvite,
  removeEditionEditor,
  revokeEditorInvite,
  updateEditionEditorRole,
  type HiitState,
} from "../actions";

/**
 * Per-edition Team & Invites panel inside `/hiit/manage`.
 * Co-Leads can add editors (global leads by handle/email, per-edition Co-Leads by handle),
 * switch roles (Author ↔ Co-Lead), remove editors, and generate/revoke shareable invite links.
 */
export function EditorsPanel({
  editionId,
  viewerRole,
  canLookupByEmail,
  editors,
  invites,
  memberSuggestions,
}: {
  editionId: string;
  viewerRole: HiitRole;
  canLookupByEmail: boolean;
  editors: HiitEditorRow[];
  invites: HiitEditorInviteRow[];
  memberSuggestions: Array<{ handle: string; name: string | null }>;
}) {
  const isCoLead = viewerRole === "co_lead";
  const [addState, addAction, addPending] = useActionState<HiitState, FormData>(addEditionEditor, undefined);
  const { ref: addRef, onSubmit: addOnSubmit } = useKeptForm(addAction, addState);
  const [invState, invAction, invPending] = useActionState<HiitState, FormData>(createEditorInvite, undefined);
  const { ref: invRef, onSubmit: invOnSubmit } = useKeptForm(invAction, invState);
  const [mutating, startMutate] = useTransition();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);

  const listId = `hiit-member-suggestions-${editionId}`;

  const copyFullInviteUrl = async (id: string, path: string) => {
    const fullUrl = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      // Clipboard blocked in non-secure contexts.
    }
  };

  return (
    <div className="space-y-5">
      <Inset tone="info" className="text-xs leading-relaxed text-ink/85">
        <strong>Global admins, heads of training, and current track trainers</strong> always have Co-Lead access. Add extra per-edition <strong>Co-Leads</strong> (full edition &amp; team control) or <strong>Question Authors</strong> (add, claim, edit, reorder &amp; remove questions) below.
      </Inset>

      {/* Direct Add Editor (Co-Lead only) */}
      {isCoLead && (
        <Card tone="default" padding="md" className="space-y-3">
          <h3 className="font-pixel text-[9px] text-title">ADD EDITOR DIRECTLY</h3>
          <form ref={addRef} onSubmit={addOnSubmit} className="space-y-3">
            <input type="hidden" name="editionId" value={editionId} />
            <div className="grid gap-3 sm:grid-cols-[1fr_11rem_auto]">
              <div className="min-w-0">
                <label className="label block" htmlFor={`hiit-ed-id-${editionId}`}>
                  {canLookupByEmail ? "CF handle or Arena email" : "Codeforces handle"}
                </label>
                <input
                  id={`hiit-ed-id-${editionId}`}
                  name="identifier"
                  list={listId}
                  required
                  placeholder={canLookupByEmail ? "tourist or student@std.psut.edu.jo" : "tourist"}
                  className="field mt-1 w-full"
                  autoComplete="off"
                />
                <datalist id={listId}>
                  {memberSuggestions.map((m) => (
                    <option key={m.handle} value={m.handle}>
                      {m.name ? `${m.handle} (${m.name})` : m.handle}
                    </option>
                  ))}
                </datalist>
              </div>
              <div className="min-w-0">
                <label className="label block" htmlFor={`hiit-ed-role-${editionId}`}>Role</label>
                <select id={`hiit-ed-role-${editionId}`} name="role" defaultValue="author" className="field mt-1 w-full">
                  <option value="author">Question Author</option>
                  <option value="co_lead">Co-Lead</option>
                </select>
              </div>
              <div className="flex items-end">
                <SubmitButton pending={addPending}>+ ADD EDITOR</SubmitButton>
              </div>
            </div>
            <FormResult state={addState} />
          </form>
        </Card>
      )}

      {/* Assigned Edition Editors */}
      <Card tone="default" padding="md" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-pixel text-[9px] text-title">EDITION EDITORS ({editors.length})</h3>
        </div>
        {editors.length === 0 ? (
          <p className="text-sm text-ink/70">No per-edition editors added yet.</p>
        ) : (
          <ul className="divide-y divide-line/15">
            {editors.map((ed) => {
              const displayName = ed.handle ?? ed.name ?? "this member";
              return (
                <li key={ed.userId} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-title">{ed.handle ?? ed.name ?? "Member"}</span>
                      <Badge tone={ed.role === "co_lead" ? "accent" : "info"}>
                        {ed.role === "co_lead" ? "CO-LEAD" : "AUTHOR"}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-ink/65">
                      {ed.name && ed.handle ? `${ed.name} · ` : ""}
                      {ed.addedByHandle ? `Added by @${ed.addedByHandle}` : "Joined via invite link"}
                    </p>
                  </div>
                  {isCoLead && (
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={mutating}
                        onClick={() => {
                          const nextRole = ed.role === "co_lead" ? "author" : "co_lead";
                          setPendingConfirm({
                            title: nextRole === "co_lead" ? `PROMOTE ${displayName} TO CO-LEAD?` : `CHANGE ${displayName} TO AUTHOR?`,
                            message:
                              nextRole === "co_lead"
                                ? `Grant ${displayName} Co-Lead access for this HIIT edition? They will be able to change campaign status, edit settings, and manage editors.`
                                : `Change ${displayName}'s role to Author? They will keep question editing access but lose Co-Lead settings and status controls.`,
                            confirmLabel: nextRole === "co_lead" ? "MAKE CO-LEAD" : "MAKE AUTHOR",
                            danger: nextRole !== "co_lead",
                            onConfirm: () => {
                              const fd = new FormData();
                              fd.set("editionId", editionId);
                              fd.set("userId", ed.userId);
                              fd.set("role", nextRole);
                              startMutate(() => updateEditionEditorRole(fd));
                            },
                          });
                        }}
                      >
                        Make {ed.role === "co_lead" ? "Author" : "Co-Lead"}
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        disabled={mutating}
                        onClick={() => {
                          setPendingConfirm({
                            title: `REMOVE ${displayName}?`,
                            message: `Remove ${displayName} from this HIIT edition's editors?`,
                            confirmLabel: "REMOVE EDITOR",
                            danger: true,
                            onConfirm: () => {
                              const fd = new FormData();
                              fd.set("editionId", editionId);
                              fd.set("userId", ed.userId);
                              startMutate(() => removeEditionEditor(fd));
                            },
                          });
                        }}
                      >
                        Remove
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {/* Shareable Editor Invite Links (Co-Lead only) */}
      {isCoLead && (
        <Card tone="default" padding="md" className="space-y-4">
          <h3 className="font-pixel text-[9px] text-title">SHAREABLE EDITOR INVITE LINKS</h3>
          <form ref={invRef} onSubmit={invOnSubmit} className="space-y-3">
            <input type="hidden" name="editionId" value={editionId} />
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="min-w-0 sm:col-span-2">
                <label className="label block" htmlFor={`hiit-inv-lbl-${editionId}`}>Label</label>
                <input
                  id={`hiit-inv-lbl-${editionId}`}
                  name="label"
                  maxLength={80}
                  placeholder="Week 2 Problem Setters"
                  className="field mt-1 w-full"
                />
              </div>
              <div className="min-w-0">
                <label className="label block" htmlFor={`hiit-inv-role-${editionId}`}>Role granted</label>
                <select id={`hiit-inv-role-${editionId}`} name="role" defaultValue="author" className="field mt-1 w-full">
                  <option value="author">Author</option>
                  <option value="co_lead">Co-Lead</option>
                </select>
              </div>
              <div className="min-w-0">
                <label className="label block" htmlFor={`hiit-inv-max-${editionId}`}>Max uses</label>
                <input
                  id={`hiit-inv-max-${editionId}`}
                  name="maxUses"
                  type="number"
                  min={1}
                  max={100}
                  placeholder="Unlimited"
                  className="field mt-1 w-full"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 text-xs">
                <label htmlFor={`hiit-inv-exp-${editionId}`} className="font-semibold text-ink/75">Expires in (days):</label>
                <input
                  id={`hiit-inv-exp-${editionId}`}
                  name="expiresInDays"
                  type="number"
                  min={1}
                  max={90}
                  defaultValue={7}
                  className="field w-20 py-1 text-xs"
                />
              </div>
              <SubmitButton pending={invPending}>+ CREATE INVITE LINK</SubmitButton>
            </div>
            <FormResult state={invState} />
          </form>

          {invites.length > 0 && (
            <ul className="divide-y divide-line/15 border-t border-line/15 pt-2">
              {invites.map((inv) => {
                const path = `/hiit/invite/${inv.code}`;
                return (
                  <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-title">{inv.label}</span>
                        <Badge tone={inv.role === "co_lead" ? "accent" : "info"}>
                          {inv.role === "co_lead" ? "CO-LEAD" : "AUTHOR"}
                        </Badge>
                        <Badge tone={inv.status === "active" ? "success" : "neutral"}>{inv.status.toUpperCase()}</Badge>
                      </div>
                      <p className="font-mono text-ink/65">
                        {path} · {inv.usesCount}
                        {inv.maxUses != null ? `/${inv.maxUses}` : ""} used
                      </p>
                    </div>
                    {inv.status === "active" && (
                      <div className="flex items-center gap-2">
                        <Button type="button" variant="secondary" size="sm" onClick={() => copyFullInviteUrl(inv.id, path)}>
                          {copiedId === inv.id ? "✓ Copied URL" : "Copy invite URL"}
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          disabled={mutating}
                          onClick={() => {
                            setPendingConfirm({
                              title: `REVOKE INVITE "${inv.label}"?`,
                              message: `Revoke invite link "${inv.label}"? Nobody else will be able to use it.`,
                              confirmLabel: "REVOKE INVITE",
                              danger: true,
                              onConfirm: () => {
                                const fd = new FormData();
                                fd.set("editionId", editionId);
                                fd.set("inviteId", inv.id);
                                startMutate(() => revokeEditorInvite(fd));
                              },
                            });
                          }}
                        >
                          Revoke
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}
      <PendingConfirmModal
        pending={pendingConfirm}
        onClear={() => setPendingConfirm(null)}
        confirmDisabled={mutating}
      />
    </div>
  );
}
