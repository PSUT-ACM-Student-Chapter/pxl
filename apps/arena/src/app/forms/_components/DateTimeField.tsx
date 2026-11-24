"use client";

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function toDateStr(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatReadable(value: string, includeTime: boolean): string | null {
  if (!value) return null;
  const [datePart, timePart] = value.split("T");
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart ?? "");
  if (!m) return null;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(dt.getTime())) return null;
  const dayStr = dt.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  if (!includeTime || !timePart) return dayStr;
  const tm = /^(\d{2}):(\d{2})$/.exec(timePart);
  if (!tm) return dayStr;
  const h = Number(tm[1]);
  const min = tm[2];
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${dayStr} · ${h12}:${min} ${ampm}`;
}

export function DateTimeField({
  id,
  value,
  onChange,
  includeTime = false,
  presetMode = "student",
}: {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  includeTime?: boolean;
  presetMode?: "student" | "deadline";
}) {
  const [datePart = "", timePart = ""] = value ? value.split("T") : ["", ""];
  const readable = formatReadable(value, includeTime);

  function setDate(nextDate: string) {
    if (!nextDate) {
      onChange("");
      return;
    }
    if (includeTime) {
      onChange(`${nextDate}T${timePart || (presetMode === "deadline" ? "23:59" : "12:00")}`);
    } else {
      onChange(nextDate);
    }
  }

  function setTime(nextTime: string) {
    if (!datePart) {
      const today = toDateStr(new Date());
      onChange(nextTime ? `${today}T${nextTime}` : "");
      return;
    }
    onChange(nextTime ? `${datePart}T${nextTime}` : `${datePart}T23:59`);
  }

  function applyOffsetDays(days: number, defaultTime?: string) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const ds = toDateStr(d);
    if (includeTime) {
      onChange(`${ds}T${defaultTime ?? (presetMode === "deadline" ? "23:59" : "12:00")}`);
    } else {
      onChange(ds);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={id}
          type="date"
          value={datePart}
          onChange={(e) => setDate(e.target.value)}
          className="h-10 border-2 border-control bg-surface px-3 text-sm text-ink focus:border-acm focus:outline-none"
        />

        {includeTime && (
          <input
            aria-label="Time"
            type="time"
            value={timePart}
            onChange={(e) => setTime(e.target.value)}
            className="h-10 border-2 border-control bg-surface px-3 text-sm text-ink focus:border-acm focus:outline-none"
          />
        )}

        {value && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="inline-flex h-10 items-center border-2 border-ink/20 bg-panel px-3 text-xs font-semibold text-ink/75 hover:border-signal hover:text-signal"
          >
            Clear
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {presetMode === "deadline" ? (
          <>
            <button
              type="button"
              onClick={() => applyOffsetDays(1, "23:59")}
              className="h-7 border border-ink/25 bg-panel px-2.5 text-xs hover:border-acm hover:bg-sky/30"
            >
              Tomorrow 11:59 PM
            </button>
            <button
              type="button"
              onClick={() => applyOffsetDays(3, "23:59")}
              className="h-7 border border-ink/25 bg-panel px-2.5 text-xs hover:border-acm hover:bg-sky/30"
            >
              +3 days
            </button>
            <button
              type="button"
              onClick={() => applyOffsetDays(7, "23:59")}
              className="h-7 border border-ink/25 bg-panel px-2.5 text-xs hover:border-acm hover:bg-sky/30"
            >
              +1 week
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => applyOffsetDays(0)}
              className="h-7 border border-ink/25 bg-panel px-2.5 text-xs hover:border-acm hover:bg-sky/30"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => applyOffsetDays(1)}
              className="h-7 border border-ink/25 bg-panel px-2.5 text-xs hover:border-acm hover:bg-sky/30"
            >
              Tomorrow
            </button>
          </>
        )}

        {readable && (
          <span className="inline-flex h-7 items-center bg-sky/45 px-2.5 font-semibold text-title">
            {readable}
          </span>
        )}
      </div>
    </div>
  );
}
