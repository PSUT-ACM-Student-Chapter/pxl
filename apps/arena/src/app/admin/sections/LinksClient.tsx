"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import {
  ADMIN_LINK_CATEGORIES,
  type AdminLink,
  type AdminLinkAudience,
  type AdminLinkCategory,
  adminLinkHost,
  isExternalAdminLink,
} from "@/lib/admin-links-model";
import {
  deleteAdminLinkAction,
  moveAdminLinkAction,
  resetAdminLinksAction,
  togglePinAdminLinkAction,
  upsertAdminLinkAction,
} from "../links-actions";

type Draft = {
  id: string;
  label: string;
  url: string;
  icon: string;
  description: string;
  category: AdminLinkCategory;
  audience: AdminLinkAudience;
  pinned: boolean;
};

const EMPTY_DRAFT: Draft = {
  id: "",
  label: "",
  url: "",
  icon: "",
  description: "",
  category: "analytics",
  audience: "staff",
  pinned: true,
};

/** Reusable clickable link card (used both on Overview quick strip and in Links & Dashboards). */
export function AdminLinkCard({ link, compact = false }: { link: AdminLink; compact?: boolean }) {
  const external = isExternalAdminLink(link.url);
  const host = adminLinkHost(link.url);

  const inner = (
    <div className="flex h-full items-start gap-3">
      <span
        aria-hidden
        className="grid h-9 w-9 shrink-0 place-items-center border-2 border-line bg-panel text-base leading-none"
      >
        {link.icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-pixel text-[10px] leading-snug text-title">
            {link.label} {external ? "↗" : "→"}
          </span>
          {link.audience === "admin" && (
            <span className="border border-line bg-console px-1.5 py-0.5 font-pixel text-[7px] text-paper">ADMIN</span>
          )}
        </div>
        {!compact && link.description && (
          <p className="mt-1 font-term text-base leading-snug text-ink/80">{link.description}</p>
        )}
        <span className="mt-1 block truncate font-mono text-[11px] text-ink/60">{host}</span>
      </div>
    </div>
  );

  const cls =
    "block h-full border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)] transition-colors hover:bg-panel";

  return external ? (
    <a href={link.url} target="_blank" rel="noopener noreferrer" className={cls}>
      {inner}
    </a>
  ) : (
    <Link href={link.url} className={cls}>
      {inner}
    </Link>
  );
}

/** Admin editor + grouped directory for external dashboards & panels. */
export function AdminLinksManager({
  links,
  canManage,
}: {
  links: AdminLink[];
  canManage: boolean;
}) {
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [editingLabel, setEditingLabel] = useState<string | null>(null);
  const [state, formAction] = useActionState(upsertAdminLinkAction, undefined);

  useEffect(() => {
    if (!state?.ok || !state.savedAt) return;
    const t = setTimeout(() => {
      setDraft(EMPTY_DRAFT);
      setEditingLabel(null);
    }, 0);
    return () => clearTimeout(t);
  }, [state?.ok, state?.savedAt]);

  const startEdit = (link: AdminLink) => {
    setDraft({
      id: link.id,
      label: link.label,
      url: link.url,
      icon: link.icon,
      description: link.description,
      category: link.category,
      audience: link.audience,
      pinned: link.pinned,
    });
    setEditingLabel(link.label);
  };

  const cancelEdit = () => {
    setDraft(EMPTY_DRAFT);
    setEditingLabel(null);
  };

  const grouped = ADMIN_LINK_CATEGORIES.map((cat) => ({
    ...cat,
    items: links.filter((l) => l.category === cat.id),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="space-y-6">
      {grouped.length === 0 ? (
        <div className="border-[3px] border-line bg-panel p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-term text-xl text-ink/80">
            &gt; no links configured yet. {canManage ? "add PostHog, Cloudflare, Coolify or other panels below." : "ask an admin to add dashboard links."}
          </p>
        </div>
      ) : (
        grouped.map((group) => (
          <div key={group.id} className="space-y-2.5">
            <div className="flex flex-wrap items-baseline gap-2">
              <h3 className="font-pixel text-[10px] tracking-wider text-title">
                {group.icon} {group.label}
              </h3>
              <span className="font-term text-base text-ink/65">· {group.hint}</span>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {group.items.map((link, groupIdx) => (
                <li key={link.id} className="flex flex-col gap-1.5">
                  <div className="flex-1">
                    <AdminLinkCard link={link} />
                  </div>
                  {canManage && (
                    <div className="flex flex-wrap items-center gap-1.5 px-0.5 text-xs">
                      <form action={togglePinAdminLinkAction}>
                        <input type="hidden" name="id" value={link.id} />
                        <button
                          type="submit"
                          className={`border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${
                            link.pinned ? "bg-amber text-console" : "bg-surface text-ink/75 hover:bg-panel"
                          }`}
                          title={link.pinned ? "Unpin from Overview" : "Pin to Overview"}
                        >
                          {link.pinned ? "★ PINNED" : "☆ PIN"}
                        </button>
                      </form>
                      <form action={moveAdminLinkAction}>
                        <input type="hidden" name="id" value={link.id} />
                        <input type="hidden" name="direction" value="up" />
                        <button
                          type="submit"
                          disabled={groupIdx === 0}
                          className="border-2 border-line bg-surface px-1.5 py-0.5 font-mono text-xs hover:bg-panel disabled:opacity-40"
                          aria-label={`Move ${link.label} up`}
                        >
                          ↑
                        </button>
                      </form>
                      <form action={moveAdminLinkAction}>
                        <input type="hidden" name="id" value={link.id} />
                        <input type="hidden" name="direction" value="down" />
                        <button
                          type="submit"
                          disabled={groupIdx === group.items.length - 1}
                          className="border-2 border-line bg-surface px-1.5 py-0.5 font-mono text-xs hover:bg-panel disabled:opacity-40"
                          aria-label={`Move ${link.label} down`}
                        >
                          ↓
                        </button>
                      </form>
                      <button
                        type="button"
                        onClick={() => startEdit(link)}
                        className="border-2 border-line bg-surface px-2 py-0.5 font-pixel text-[8px] hover:bg-panel"
                      >
                        EDIT
                      </button>
                      <form action={deleteAdminLinkAction} className="ml-auto">
                        <input type="hidden" name="id" value={link.id} />
                        <ConfirmButton
                          message={`Remove "${link.label}" from the admin links list?`}
                          className="border-2 border-line bg-surface px-2 py-0.5 font-pixel text-[8px] text-signal hover:bg-signal hover:text-white"
                        >
                          REMOVE
                        </ConfirmButton>
                      </form>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))
      )}

      {canManage && (
        <div className="border-[3px] border-line bg-surface p-4 shadow-[4px_4px_0_0_var(--color-shadow)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-pixel text-[10px] text-title">
              {editingLabel ? `EDIT LINK: ${editingLabel}` : "+ ADD DASHBOARD OR PANEL LINK"}
            </h3>
            {editingLabel ? (
              <button
                type="button"
                onClick={cancelEdit}
                className="border-2 border-line bg-panel px-2.5 py-1 font-pixel text-[8px] hover:bg-surface"
              >
                CANCEL EDIT
              </button>
            ) : (
              <form action={resetAdminLinksAction}>
                <ConfirmButton
                  message="Replace all current links with the starter defaults (PostHog, Cloudflare, Reviews Admin, etc.)?"
                  className="border-2 border-line bg-panel px-2.5 py-1 font-pixel text-[8px] text-ink/75 hover:bg-surface"
                >
                  RESTORE DEFAULTS
                </ConfirmButton>
              </form>
            )}
          </div>

          <form action={formAction} className="space-y-3">
            {draft.id && <input type="hidden" name="id" value={draft.id} />}
            <div className="flex flex-wrap gap-3">
              <label className="min-w-48 flex-1 block">
                <span className="block font-pixel text-[8px] text-ink/75">LABEL</span>
                <input
                  name="label"
                  required
                  maxLength={60}
                  value={draft.label}
                  onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
                  placeholder="e.g. Coolify Panel or PostHog · Arena"
                  className="mt-1 w-full border-2 border-line bg-panel px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="min-w-48 flex-[2] block">
                <span className="block font-pixel text-[8px] text-ink/75">URL</span>
                <input
                  name="url"
                  required
                  maxLength={500}
                  value={draft.url}
                  onChange={(e) => setDraft((d) => ({ ...d, url: e.target.value }))}
                  placeholder="https://eu.posthog.com/project/... or /admin?..."
                  className="mt-1 w-full border-2 border-line bg-panel px-2.5 py-1.5 font-mono text-sm"
                />
              </label>
              <label className="w-24 block">
                <span className="block font-pixel text-[8px] text-ink/75">ICON</span>
                <input
                  name="icon"
                  maxLength={8}
                  value={draft.icon}
                  onChange={(e) => setDraft((d) => ({ ...d, icon: e.target.value }))}
                  placeholder="🦔"
                  className="mt-1 w-full border-2 border-line bg-panel px-2.5 py-1.5 text-center text-sm"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-3">
              <label className="min-w-48 flex-[2] block">
                <span className="block font-pixel text-[8px] text-ink/75">SHORT DESCRIPTION (OPTIONAL)</span>
                <input
                  name="description"
                  maxLength={140}
                  value={draft.description}
                  onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                  placeholder="What this dashboard or panel is for"
                  className="mt-1 w-full border-2 border-line bg-panel px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="min-w-40 flex-1 block">
                <span className="block font-pixel text-[8px] text-ink/75">CATEGORY</span>
                <select
                  name="category"
                  value={draft.category}
                  onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value as AdminLinkCategory }))}
                  className="mt-1 w-full border-2 border-line bg-panel px-2.5 py-1.5 text-sm"
                >
                  {ADMIN_LINK_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.icon} {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-40 flex-1 block">
                <span className="block font-pixel text-[8px] text-ink/75">VISIBLE TO</span>
                <select
                  name="audience"
                  value={draft.audience}
                  onChange={(e) => setDraft((d) => ({ ...d, audience: e.target.value as AdminLinkAudience }))}
                  className="mt-1 w-full border-2 border-line bg-panel px-2.5 py-1.5 text-sm"
                >
                  <option value="staff">All admin panel staff</option>
                  <option value="admin">Super admins only</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="pinned"
                  checked={draft.pinned}
                  onChange={(e) => setDraft((d) => ({ ...d, pinned: e.target.checked }))}
                  className="h-4 w-4 accent-acm"
                />
                <span>Pin to Overview quick links</span>
              </label>
              <SubmitButton pendingText="SAVING...">{editingLabel ? "SAVE CHANGES" : "ADD LINK"}</SubmitButton>
            </div>

            <FormResult state={state} />
          </form>
        </div>
      )}
    </div>
  );
}
