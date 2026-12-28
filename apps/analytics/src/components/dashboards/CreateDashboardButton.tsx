"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { useModalA11y } from "@/components/useModalA11y";
import { STARTER_DASHBOARDS } from "@/lib/starter-dashboards";

export function CreateDashboardButton() {
  const router = useRouter();
  const dialogRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"private" | "shared">("private");
  const [cloneSlug, setCloneSlug] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClose = useCallback(() => setOpen(false), []);
  useModalA11y(open, dialogRef, handleClose);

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

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-dash-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) handleClose();
          }}
        >
          <form
            ref={dialogRef}
            tabIndex={-1}
            onSubmit={handleCreate}
            className="panel flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between border-b-2 border-line bg-navy px-5 py-3.5 text-paper">
              <h2 id="create-dash-title" className="text-sm font-bold">
                New Custom Dashboard
              </h2>
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close modal"
                className="grid h-8 w-8 cursor-pointer place-items-center border border-paper/40 text-sm hover:bg-paper/15"
              >
                ×
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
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
            </div>

            <div className="flex items-center justify-end gap-2 border-t-2 border-line bg-panel px-5 py-3.5">
              <button type="button" onClick={handleClose} className="btn btn-ghost text-xs">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="btn text-xs">
                {saving ? "Creating…" : "Create Dashboard"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
