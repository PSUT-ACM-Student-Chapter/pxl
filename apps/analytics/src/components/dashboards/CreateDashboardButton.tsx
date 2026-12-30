"use client";

import { useRouter } from "next/navigation";
import { useCallback, useId, useState } from "react";
import { Dialog } from "@pxl/ui/Dialog";
import { STARTER_DASHBOARDS } from "@/lib/starter-dashboards";

export function CreateDashboardButton() {
  const router = useRouter();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"private" | "shared">("private");
  const [cloneSlug, setCloneSlug] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClose = useCallback(() => {
    if (!saving) setOpen(false);
  }, [saving]);

  const handleOpen = () => {
    setTitle("");
    setDescription("");
    setVisibility("private");
    setCloneSlug("");
    setError(null);
    setOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() && !cloneSlug) {
      setError("Please enter a dashboard title.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/dashboards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim() || undefined,
          visibility,
          cloneFromStarterSlug: cloneSlug || undefined,
        }),
      });
      const json = (await res.json()) as { slug?: string; error?: string };
      if (!res.ok || !json.slug) {
        setError(json.error ?? "Failed to create dashboard.");
        return;
      }
      setOpen(false);
      router.push(`/d/${json.slug}`);
    } catch {
      setError("Network error while creating dashboard.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button type="button" onClick={handleOpen} className="btn text-xs">
        + New Dashboard
      </button>

      <Dialog
        open={open}
        onClose={handleClose}
        title="New Custom Dashboard"
        size="sm"
        disableClose={saving}
        footer={
          <>
            <button type="button" onClick={handleClose} disabled={saving} className="btn btn-ghost text-xs">
              Cancel
            </button>
            <button type="submit" form={formId} disabled={saving} className="btn text-xs">
              {saving ? "Creating…" : "Create Dashboard"}
            </button>
          </>
        }
      >
        <form id={formId} onSubmit={handleCreate} className="space-y-4">
          {error && (
            <div role="alert" className="border-2 border-signal bg-signal/10 p-3 text-xs text-title">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="cd-title" className="block text-xs font-semibold text-title">
              Title
            </label>
            <input
              id="cd-title"
              type="text"
              maxLength={80}
              required={!cloneSlug}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="field mt-1"
              placeholder="e.g. Spring Semester Training Health"
            />
          </div>

          <div>
            <label htmlFor="cd-desc" className="block text-xs font-semibold text-title">
              Description (optional)
            </label>
            <input
              id="cd-desc"
              type="text"
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="field mt-1"
              placeholder="What questions does this dashboard answer?"
            />
          </div>

          <div>
            <label htmlFor="cd-starter" className="block text-xs font-semibold text-title">
              Start From
            </label>
            <select
              id="cd-starter"
              value={cloneSlug}
              onChange={(e) => setCloneSlug(e.target.value)}
              className="field mt-1"
            >
              <option value="">Blank Dashboard</option>
              {STARTER_DASHBOARDS.map((s) => (
                <option key={s.slug} value={s.slug}>
                  Clone: {s.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="block text-xs font-semibold text-title">Visibility</span>
            <div className="mt-1 flex gap-2">
              <button
                type="button"
                onClick={() => setVisibility("private")}
                className={`btn flex-1 text-xs ${visibility === "private" ? "" : "btn-ghost"}`}
                aria-pressed={visibility === "private"}
              >
                Private (Only Me)
              </button>
              <button
                type="button"
                onClick={() => setVisibility("shared")}
                className={`btn flex-1 text-xs ${visibility === "shared" ? "" : "btn-ghost"}`}
                aria-pressed={visibility === "shared"}
              >
                Shared with Staff
              </button>
            </div>
          </div>
        </form>
      </Dialog>
    </>
  );
}
