"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { slugifyRoleName } from "@/lib/policy-ui";
import {
  ANALYTICS_CAPABILITIES,
  ARENA_CAPABILITIES,
  IDE_CAPABILITIES,
  REVIEWS_NAMESPACED_CAPABILITIES,
  type PxlApp,
} from "@pxl/policy";
import { ROLE_COLOR_CHOICES } from "@/lib/policy-catalog";
import {
  deleteRoleAction,
  installPresetRolesAction,
  saveRoleAction,
  type PolicyActionResult,
} from "../policy-actions";
import {
  PolicyDrawer,
  PolicyNotice,
  PolicySection,
  PolicySegmentedControl,
  PolicyToolbar,
} from "./PolicyPrimitives";

export type RoleRowData = {
  slug: string;
  name: string;
  description: string | null;
  color: string;
  priority: number;
  isSystem: boolean;
  isSuper: boolean;
  capabilities: string[];
  memberCount: number;
  memberPreviews: string[];
};

const ALL_CAPS = [
  ...ARENA_CAPABILITIES.map((c) => ({ ...c, app: "arena" as PxlApp })),
  ...REVIEWS_NAMESPACED_CAPABILITIES.map((c) => ({ ...c, app: "reviews" as PxlApp })),
  ...IDE_CAPABILITIES.map((c) => ({ ...c, app: "ide" as PxlApp })),
  ...ANALYTICS_CAPABILITIES.map((c) => ({ ...c, app: "analytics" as PxlApp })),
];

const MATRIX_GROUPS = [...new Set(ALL_CAPS.map((c) => c.group))];

function dotClassFromRoleColor(color: string): string {
  const bg = color.split(" ").find((token) => token.startsWith("bg-"));
  return bg ?? "bg-panel";
}

type EditorTarget =
  | { kind: "edit"; role: RoleRowData }
  | { kind: "create"; seed?: { name: string; description: string; color: string; priority: number; capabilities: string[] } };

export function PolicyRolesClient({
  roles,
  missingPresetNames,
}: {
  roles: RoleRowData[];
  missingPresetNames: string[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"list" | "matrix">("list");
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.slug.toLowerCase().includes(q) ||
        (r.description ?? "").toLowerCase().includes(q),
    );
  }, [roles, query]);

  function report(res: PolicyActionResult) {
    setNotice(res.ok ? { ok: true, text: res.message } : { ok: false, text: res.error });
  }

  function handleInstallPresets() {
    startTransition(async () => {
      const res = await installPresetRolesAction();
      report(res);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <PolicyNotice notice={notice} onDismiss={() => setNotice(null)} />

      {missingPresetNames.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-2 border-acm/50 bg-sky/30 px-4 py-3 text-xs">
          <p className="min-w-0 flex-1 text-ink">
            <strong className="text-title">
              {missingPresetNames.length} built-in role preset{missingPresetNames.length === 1 ? "" : "s"} available:
            </strong>{" "}
            {missingPresetNames.join(", ")}.
          </p>
          <Button type="button" variant="secondary" size="sm" disabled={isPending} onClick={handleInstallPresets}>
            {isPending ? "Installing…" : "Install presets"}
          </Button>
        </div>
      )}

      {/* One calm unified toolbar */}
      <PolicyToolbar>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search roles..."
          aria-label="Search roles"
          className="field min-w-48 flex-1 !py-1.5 text-sm"
        />
        <PolicySegmentedControl
          ariaLabel="Roles view mode"
          value={view}
          onChange={setView}
          options={[
            { value: "list", label: "List" },
            { value: "matrix", label: "Matrix" },
          ]}
        />
        <Button type="button" variant="primary" size="sm" onClick={() => setEditor({ kind: "create" })}>
          + New role
        </Button>
      </PolicyToolbar>

      {view === "list" ? (
        <PolicySection title={`Roles (${filtered.length})`}>
          <ul className="divide-y divide-line-soft">
            {filtered.length === 0 ? (
              <li className="p-8 text-center text-sm text-ink/70">
                No roles match “{query}”.
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="ml-2 cursor-pointer font-medium text-acm-dark underline"
                  >
                    Reset filter
                  </button>
                )}
              </li>
            ) : (
              filtered.map((role) => (
                <li key={role.slug}>
                  <button
                    type="button"
                    onClick={() => setEditor({ kind: "edit", role })}
                    className="flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-3.5 text-left transition-colors hover:bg-panel/55 focus-visible:outline-3 focus-visible:outline-offset-[-3px] focus-visible:outline-amber"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className={`inline-block h-3 w-3 shrink-0 rounded-full border border-line/40 ${dotClassFromRoleColor(role.color)}`}
                        />
                        <span className="truncate text-sm font-semibold text-title">{role.name}</span>
                      </div>
                      {role.description && (
                        <p className="mt-0.5 truncate pl-5.5 text-xs text-ink/65">{role.description}</p>
                      )}
                    </div>
                    <div className="shrink-0 text-right text-xs text-ink/70">
                      <div className="font-medium text-ink">
                        {role.memberCount} member{role.memberCount === 1 ? "" : "s"}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-ink/60">
                        {role.isSuper
                          ? "All permissions"
                          : `${role.capabilities.length} permission${role.capabilities.length === 1 ? "" : "s"}`}
                      </div>
                    </div>
                  </button>
                </li>
              ))
            )}
          </ul>
        </PolicySection>
      ) : (
        <PolicySection title={`Permission compare matrix (${filtered.length} roles)`}>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b-2 border-line-soft bg-panel text-left">
                <th className="sticky left-0 bg-panel px-3.5 py-2.5 font-semibold text-title">
                  Permission group
                </th>
                {filtered.map((r) => (
                  <th key={r.slug} className="whitespace-nowrap px-3 py-2.5 text-center">
                    <button
                      type="button"
                      onClick={() => setEditor({ kind: "edit", role: r })}
                      className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-title hover:underline"
                    >
                      <span
                        aria-hidden="true"
                        className={`inline-block h-2.5 w-2.5 rounded-full border border-line/40 ${dotClassFromRoleColor(r.color)}`}
                      />
                      {r.name}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {MATRIX_GROUPS.map((group) => {
                const groupCaps = ALL_CAPS.filter((c) => c.group === group);
                return (
                  <tr key={group} className="hover:bg-panel/45">
                    <td className="sticky left-0 whitespace-nowrap bg-surface px-3.5 py-2.5 font-medium text-ink">
                      {group}{" "}
                      <span className="font-mono text-[11px] text-ink/55">({groupCaps.length})</span>
                    </td>
                    {filtered.map((r) => {
                      const count = r.isSuper
                        ? groupCaps.length
                        : groupCaps.filter((c) => r.capabilities.includes(c.key)).length;
                      const full = count === groupCaps.length;
                      return (
                        <td key={r.slug} className="px-3 py-2.5 text-center font-mono">
                          {count === 0 ? (
                            <span className="text-ink/30">—</span>
                          ) : full ? (
                            <span className="font-semibold text-crt dark:text-phosphor">All</span>
                          ) : (
                            <span className="font-semibold text-acm-dark">
                              {count}/{groupCaps.length}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </PolicySection>
      )}

      {editor && (
        <RoleEditorDrawer
          key={editor.kind === "edit" ? `edit:${editor.role.slug}` : `create:${editor.seed?.name ?? "blank"}`}
          editor={editor}
          onClose={() => setEditor(null)}
          onDuplicate={(role) =>
            setEditor({
              kind: "create",
              seed: {
                name: `${role.name} Copy`,
                description: role.description ?? "",
                color: role.color,
                priority: role.priority,
                capabilities: role.isSuper ? [] : [...role.capabilities],
              },
            })
          }
          onDone={(res) => {
            report(res);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function RoleEditorDrawer({
  editor,
  onClose,
  onDuplicate,
  onDone,
}: {
  editor: EditorTarget;
  onClose: () => void;
  onDuplicate: (role: RoleRowData) => void;
  onDone: (res: PolicyActionResult) => void;
}) {
  const existing = editor.kind === "edit" ? editor.role : null;
  const seed = editor.kind === "create" ? editor.seed : undefined;

  const [name, setName] = useState(existing?.name ?? seed?.name ?? "");
  const [slug, setSlug] = useState(existing?.slug ?? (seed?.name ? slugifyRoleName(seed.name) : ""));
  const [slugTouched, setSlugTouched] = useState(Boolean(existing));
  const [description, setDescription] = useState(existing?.description ?? seed?.description ?? "");
  const [color, setColor] = useState(existing?.color ?? seed?.color ?? "bg-sky text-title");
  const [priority, setPriority] = useState(existing?.priority ?? seed?.priority ?? 20);
  const [selectedCaps, setSelectedCaps] = useState<string[]>(
    existing?.capabilities ?? seed?.capabilities ?? [],
  );
  const [capApp, setCapApp] = useState<PxlApp>("arena");
  const [capSearch, setCapSearch] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const selectedSet = useMemo(() => new Set(selectedCaps), [selectedCaps]);

  const countByApp = useMemo(
    () => ({
      arena: ARENA_CAPABILITIES.filter((c) => selectedSet.has(c.key)).length,
      reviews: REVIEWS_NAMESPACED_CAPABILITIES.filter((c) => selectedSet.has(c.key)).length,
      ide: IDE_CAPABILITIES.filter((c) => selectedSet.has(c.key)).length,
    }),
    [selectedSet],
  );

  const visibleCaps = useMemo(() => {
    const q = capSearch.trim().toLowerCase();
    return ALL_CAPS.filter((c) => {
      if (c.app !== capApp) return false;
      if (!q) return true;
      return (
        c.label.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q)
      );
    });
  }, [capApp, capSearch]);

  const visibleGroups = useMemo(() => {
    const out: Array<{ group: string; caps: typeof visibleCaps }> = [];
    const map = new Map<string, typeof visibleCaps>();
    for (const c of visibleCaps) {
      let list = map.get(c.group);
      if (!list) {
        list = [];
        map.set(c.group, list);
        out.push({ group: c.group, caps: list });
      }
      list.push(c);
    }
    return out;
  }, [visibleCaps]);

  function toggleCap(key: string) {
    setSelectedCaps((prev) => (prev.includes(key) ? prev.filter((c) => c !== key) : [...prev, key]));
  }

  function toggleGroup(groupCaps: typeof visibleCaps) {
    const allSelected = groupCaps.every((c) => selectedSet.has(c.key));
    setSelectedCaps((prev) => {
      const next = new Set(prev);
      for (const c of groupCaps) {
        if (allSelected) next.delete(c.key);
        else next.add(c.key);
      }
      return [...next];
    });
  }

  function handleSave() {
    setDrawerError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("slug", slug);
      fd.set("name", name);
      fd.set("description", description);
      fd.set("color", color);
      fd.set("priority", String(priority));
      for (const c of selectedCaps) fd.append("capabilities", c);
      const res = await saveRoleAction(fd);
      if (!res.ok) {
        setDrawerError(res.error);
        return;
      }
      onDone(res);
      onClose();
    });
  }

  function handleDelete() {
    if (!existing) return;
    setDrawerError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("slug", existing.slug);
      const res = await deleteRoleAction(fd);
      if (!res.ok) {
        setDrawerError(res.error);
        return;
      }
      onDone(res);
      onClose();
    });
  }

  return (
    <PolicyDrawer
      open
      wide
      onClose={onClose}
      title={existing ? existing.name : "New custom role"}
      subtitle={
        existing
          ? `${existing.memberCount} assigned member${existing.memberCount === 1 ? "" : "s"} · slug: ${existing.slug}`
          : "Pick a name, badge color, and permissions across Arena, Reviews, and IDE."
      }
      footer={
        <>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {existing && (
              <>
                <Link
                  href={`/admin?section=policy&tab=inspector&simAuth=handle&simRole=${encodeURIComponent(existing.slug)}`}
                  className="font-medium text-acm-dark hover:underline"
                >
                  Check access
                </Link>
                {!existing.isSuper && (
                  <button
                    type="button"
                    onClick={() => onDuplicate(existing)}
                    className="cursor-pointer text-ink/75 hover:text-title hover:underline"
                  >
                    Duplicate
                  </button>
                )}
                {!existing.isSystem && !existing.isSuper &&
                  (confirmDelete ? (
                    <span className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={handleDelete}
                        className="cursor-pointer font-semibold text-signal hover:underline dark:text-rose-400"
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="cursor-pointer text-ink/65 hover:text-ink"
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="cursor-pointer text-signal hover:underline dark:text-rose-400"
                    >
                      Delete
                    </button>
                  ))}
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={isPending}>
              Cancel
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={handleSave} disabled={isPending}>
              {isPending ? "Saving…" : existing ? "Save role" : "Create role"}
            </Button>
          </div>
        </>
      }
    >
      <div className="space-y-5">
        {drawerError && (
          <p role="alert" className="rounded-[2px] border border-signal bg-signal/10 px-3 py-2 text-xs text-ink">
            {drawerError}
          </p>
        )}

        {/* Identity fields (Priority always editable in both create & edit modes) */}
        <div className="space-y-3">
          <div className={`grid gap-3 ${existing ? "sm:grid-cols-[1fr_92px]" : "sm:grid-cols-[1fr_1fr_88px]"}`}>
            <div>
              <label htmlFor="role-name" className="block text-xs font-semibold text-title">
                Role name
              </label>
              <input
                id="role-name"
                type="text"
                maxLength={48}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (!slugTouched) setSlug(slugifyRoleName(e.target.value));
                }}
                placeholder="e.g. Event Host"
                className="field mt-1 w-full !py-1.5 text-sm"
              />
            </div>

            {!existing && (
              <div>
                <label htmlFor="role-slug" className="block text-xs font-semibold text-title">
                  Slug
                </label>
                <input
                  id="role-slug"
                  type="text"
                  maxLength={32}
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(e.target.value.toLowerCase());
                  }}
                  placeholder="event-host"
                  className="field mt-1 w-full !py-1.5 font-mono text-sm"
                />
              </div>
            )}

            <div>
              <label htmlFor="role-prio" className="block text-xs font-semibold text-title">
                Priority
              </label>
              <input
                id="role-prio"
                type="number"
                min={0}
                max={999}
                value={priority}
                onChange={(e) => {
                  const n = Number.parseInt(e.target.value, 10);
                  setPriority(Number.isFinite(n) ? Math.max(0, Math.min(999, n)) : 0);
                }}
                className="field mt-1 w-full !py-1.5 font-mono text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="role-desc" className="block text-xs font-semibold text-title">
              Description
            </label>
            <input
              id="role-desc"
              type="text"
              maxLength={200}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this role can manage"
              className="field mt-1 w-full !py-1.5 text-sm"
            />
          </div>

          {/* Visual color swatches + live badge preview */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-semibold text-title">Color</span>
              {ROLE_COLOR_CHOICES.map((c) => {
                const selected = color === c.value;
                return (
                  <button
                    key={c.value}
                    type="button"
                    title={c.label}
                    aria-label={c.label}
                    aria-pressed={selected}
                    onClick={() => setColor(c.value)}
                    className={`h-6 w-6 cursor-pointer rounded-full border-2 transition-transform pointer-coarse:h-9 pointer-coarse:w-9 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${dotClassFromRoleColor(c.value)} ${
                      selected ? "scale-110 border-title ring-2 ring-amber" : "border-line/40"
                    }`}
                  />
                );
              })}
            </div>
            <span className={`px-2 py-0.5 font-pixel text-[8px] ${color}`}>
              {(name || "PREVIEW").toUpperCase()}
            </span>
          </div>
        </div>

        {/* Assigned members preview */}
        {existing && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-line-soft bg-panel px-3 py-2 text-xs">
            <span className="min-w-0 truncate text-ink/80">
              {existing.memberCount === 0 ? (
                "No members assigned yet."
              ) : (
                <>
                  <strong className="text-title">Assigned to:</strong>{" "}
                  {existing.memberPreviews.join(", ")}
                  {existing.memberCount > existing.memberPreviews.length &&
                    ` +${existing.memberCount - existing.memberPreviews.length} more`}
                </>
              )}
            </span>
            <Link
              href="/admin?section=people&tab=members"
              className="shrink-0 font-medium text-acm-dark hover:underline"
            >
              Manage →
            </Link>
          </div>
        )}

        {/* Permissions picker */}
        {existing?.isSuper ? (
          <p className="rounded-[2px] border border-line-soft bg-panel p-3 text-xs text-ink/80">
            Super-admin roles always hold every permission across Arena, Reviews, and IDE to prevent accidental lockout.
          </p>
        ) : (
          <div className="space-y-3 border-t border-line-soft pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <PolicySegmentedControl
                ariaLabel="Permission app group"
                value={capApp}
                onChange={setCapApp}
                options={[
                  { value: "arena", label: "Arena", badge: `${countByApp.arena}/${ARENA_CAPABILITIES.length}` },
                  { value: "reviews", label: "Reviews", badge: `${countByApp.reviews}/${REVIEWS_NAMESPACED_CAPABILITIES.length}` },
                  { value: "ide", label: "IDE", badge: `${countByApp.ide}/${IDE_CAPABILITIES.length}` },
                ]}
              />
              <input
                type="search"
                aria-label="Filter permissions"
                value={capSearch}
                onChange={(e) => setCapSearch(e.target.value)}
                placeholder="Filter permissions..."
                className="field w-44 !py-1 text-xs"
              />
            </div>

            <div className="space-y-4">
              {visibleGroups.length === 0 ? (
                <p className="py-4 text-center text-xs text-ink/65">No permissions match “{capSearch}”.</p>
              ) : (
                visibleGroups.map(({ group, caps }) => {
                  const allSelected = caps.every((c) => selectedSet.has(c.key));
                  return (
                    <div key={group} className="space-y-1.5">
                      <div className="flex items-center justify-between px-1 text-xs">
                        <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-ink/65">
                          {group}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleGroup(caps)}
                          className="cursor-pointer font-medium text-acm-dark hover:underline"
                        >
                          {allSelected ? "Clear" : "Select all"}
                        </button>
                      </div>
                      <div className="divide-y divide-line-soft rounded-[2px] border border-line-soft bg-surface">
                        {caps.map((cap) => {
                          const checked = selectedSet.has(cap.key);
                          return (
                            <label
                              key={cap.key}
                              className={`flex cursor-pointer items-start justify-between gap-3 px-3 py-2 text-xs transition-colors ${
                                checked ? "bg-sky/25" : "hover:bg-panel/50"
                              }`}
                            >
                              <span className="min-w-0">
                                <span className="block font-semibold text-title">{cap.label}</span>
                                <span className="block text-ink/65">{cap.description}</span>
                              </span>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleCap(cap.key)}
                                className="mt-0.5 h-4 w-4 shrink-0 accent-acm"
                              />
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </PolicyDrawer>
  );
}
