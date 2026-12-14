"use client";

import type { CanvasTool } from "./LabCanvas";

/** Crisp architectural SVG toolbar icons matching the Lab Seatmap UI Kit (dark & light). */
export function ToolIcon({ tool, className = "h-4 w-4" }: { tool: CanvasTool; className?: string }) {
  switch (tool) {
    case "select":
      return (
        <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden>
          <path
            d="M4.5 3.5L15.5 10L10.2 11.4L8.2 16.5L4.5 3.5Z"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
            fill="currentColor"
            fillOpacity="0.2"
          />
        </svg>
      );
    case "hand":
      return (
        <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden>
          <path
            d="M7.5 10V5.5a1 1 0 112 0V9m0-3.5V4.5a1 1 0 112 0V9m0-3.5a1 1 0 112 0V10m0-2a1 1 0 112 0v4.5a4.5 4.5 0 01-4.5 4.5H9.8a4.3 4.3 0 01-3.4-1.7l-2.1-2.8a1.1 1.1 0 011.7-1.4L7.5 11.5V10Z"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "seat":
      return (
        <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden>
          <rect x="3" y="3.5" width="14" height="9.5" rx="1.5" stroke="currentColor" strokeWidth="1.6" fill="currentColor" fillOpacity="0.15" />
          <path d="M7.5 16.5h5M10 13v3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "row":
      return (
        <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden>
          <rect x="2" y="4.5" width="4.5" height="5.5" rx="0.8" stroke="currentColor" strokeWidth="1.3" fill="currentColor" fillOpacity="0.15" />
          <rect x="7.75" y="4.5" width="4.5" height="5.5" rx="0.8" stroke="currentColor" strokeWidth="1.3" fill="currentColor" fillOpacity="0.15" />
          <rect x="13.5" y="4.5" width="4.5" height="5.5" rx="0.8" stroke="currentColor" strokeWidth="1.3" fill="currentColor" fillOpacity="0.15" />
          <path d="M3 13.5h2.5M8.75 13.5h2.5M14.5 13.5h2.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M2 16h16" stroke="currentColor" strokeWidth="1.1" strokeOpacity="0.55" strokeLinecap="round" />
        </svg>
      );
    case "blocked":
      return (
        <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden>
          <circle cx="10" cy="10" r="6.8" stroke="currentColor" strokeWidth="1.7" />
          <path d="M5.2 14.8L14.8 5.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    case "desk":
      return (
        <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden>
          <rect x="2.5" y="5" width="15" height="3.2" rx="0.8" stroke="currentColor" strokeWidth="1.5" fill="currentColor" fillOpacity="0.2" />
          <path d="M4.2 8.2V16M15.8 8.2V16M4.2 12h11.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case "wall":
      return (
        <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden>
          <rect x="2.5" y="4" width="15" height="12" rx="1" stroke="currentColor" strokeWidth="1.5" />
          <path d="M2.5 8h15M2.5 12h15M8 4v4M13.5 8v4M7 12v4" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      );
    case "board":
      return (
        <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden>
          <rect x="3" y="3.5" width="14" height="9" rx="1" stroke="currentColor" strokeWidth="1.5" fill="currentColor" fillOpacity="0.15" />
          <path d="M10 12.5V16.5M7 16.5l3-4 3 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "door":
      return (
        <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden>
          <path d="M4 16.5V3.5h8.5v13" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M4 3.5l6.5 1.8v11.2" stroke="currentColor" strokeWidth="1.4" fill="currentColor" fillOpacity="0.18" />
          <path d="M12.5 16.5a5 5 0 004.5-5" stroke="currentColor" strokeWidth="1.3" strokeDasharray="2 2" strokeLinecap="round" />
        </svg>
      );
    case "proctor":
      return (
        <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden>
          <path d="M5.5 16.5V4M5.5 4.5h8.5l-2 3 2 3H5.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="currentColor" fillOpacity="0.2" />
        </svg>
      );
    case "erase":
      return (
        <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden>
          <path
            d="M11.6 4.2l4.2 4.2a1.4 1.4 0 010 2l-5.4 5.4H6.2l-2-2a1.4 1.4 0 010-2l5.4-7.6a1.4 1.4 0 012 0Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path d="M8.5 8.5l4.2 4.2M4.5 16h11.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
  }
}

/** Top-down single-monitor workstation SVG (monitor + keyboard + office chair(s)) */
export function SeatWorkstationSvg({
  occupied,
  blocked,
  chairCount = 1,
}: {
  occupied: boolean;
  blocked: boolean;
  chairCount?: number;
}) {
  const chairs = blocked ? 0 : Math.max(1, Math.min(3, chairCount));
  return (
    <svg
      viewBox="0 0 100 58"
      fill="none"
      className="pointer-events-none h-full w-full"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden
    >
      {/* Top-down Monitor (front of desk) */}
      <g opacity={blocked ? 0.45 : 1}>
        <path
          d="M28 5h44l-3 9H31L28 5Z"
          fill={occupied ? "var(--color-acm)" : "currentColor"}
          fillOpacity={occupied ? 0.35 : 0.18}
          stroke={occupied ? "var(--color-acm)" : "currentColor"}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <rect
          x="42"
          y="14"
          width="16"
          height="3.5"
          rx="1"
          fill="currentColor"
          fillOpacity="0.35"
        />
      </g>

      {/* Top-down Keyboard */}
      <g opacity={blocked ? 0.35 : 0.85}>
        <rect
          x="33"
          y="21"
          width="34"
          height="10"
          rx="1.5"
          fill="currentColor"
          fillOpacity="0.1"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <path
          d="M36 24.5h28M36 27.5h22M60 27.5h4"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeDasharray="2 1.5"
          strokeLinecap="round"
        />
      </g>

      {/* Occupied person badge dot */}
      {occupied && !blocked && (
        <g transform="translate(76, 20)">
          <circle cx="6" cy="4" r="3" fill="var(--color-acm)" />
          <path d="M1.5 11.5c.6-2.5 2.4-3.8 4.5-3.8s3.9 1.3 4.5 3.8" fill="var(--color-acm)" />
        </g>
      )}

      {/* Top-down Office Chair(s) behind desk */}
      {chairs > 0 &&
        Array.from({ length: chairs }).map((_, idx) => {
          const offsetX = chairs === 1 ? 50 : chairs === 2 ? 34 + idx * 32 : 22 + idx * 28;
          return (
            <g key={idx} transform={`translate(${offsetX - 13}, 36)`}>
              {/* Armrests */}
              <rect
                x="0.5"
                y="4"
                width="3"
                height="10"
                rx="1.5"
                fill="currentColor"
                fillOpacity="0.25"
                stroke={occupied ? "var(--color-acm)" : "currentColor"}
                strokeWidth="1.1"
              />
              <rect
                x="22.5"
                y="4"
                width="3"
                height="10"
                rx="1.5"
                fill="currentColor"
                fillOpacity="0.25"
                stroke={occupied ? "var(--color-acm)" : "currentColor"}
                strokeWidth="1.1"
              />
              {/* Seat cushion */}
              <rect
                x="4.5"
                y="2"
                width="17"
                height="12"
                rx="4"
                fill={occupied ? "var(--color-acm)" : "currentColor"}
                fillOpacity={occupied ? 0.25 : 0.14}
                stroke={occupied ? "var(--color-acm)" : "currentColor"}
                strokeWidth="1.4"
              />
              {/* Backrest arc */}
              <path
                d="M4 13.5c2 4.5 16 4.5 18 0"
                stroke={occupied ? "var(--color-acm)" : "currentColor"}
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </g>
          );
        })}
    </svg>
  );
}

/** Top-down Dual-Monitor Desk SVG matching the UI Kit DESK card */
export function DualMonitorDeskSvg() {
  return (
    <svg
      viewBox="0 0 120 64"
      fill="none"
      className="pointer-events-none h-full w-full"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden
    >
      {/* Left angled monitor */}
      <g transform="rotate(-12 40 16)">
        <rect x="20" y="10" width="34" height="8" rx="1.5" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1.6" />
        <rect x="31" y="18" width="12" height="3" rx="0.8" fill="currentColor" fillOpacity="0.35" />
      </g>
      {/* Right angled monitor */}
      <g transform="rotate(12 80 16)">
        <rect x="66" y="10" width="34" height="8" rx="1.5" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1.6" />
        <rect x="77" y="18" width="12" height="3" rx="0.8" fill="currentColor" fillOpacity="0.35" />
      </g>
      {/* Keyboard */}
      <rect x="44" y="28" width="32" height="9" rx="1.5" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.2" />
      <path d="M47 31.5h26M47 34.5h20" stroke="currentColor" strokeWidth="1.1" strokeDasharray="2 1.5" />
      {/* Chair */}
      <g transform="translate(47, 43)">
        <rect x="0.5" y="4" width="3" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.1" />
        <rect x="22.5" y="4" width="3" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.1" />
        <rect x="4.5" y="2" width="17" height="11" rx="4" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="1.4" />
        <path d="M4 12.5c2 4.2 16 4.2 18 0" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </g>
    </svg>
  );
}

/** Architectural top-down Door swing arc SVG */
export function DoorSwingSvg() {
  return (
    <svg
      viewBox="0 0 80 44"
      fill="none"
      className="pointer-events-none h-full w-full"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden
    >
      {/* Wall jambs */}
      <rect x="2" y="4" width="14" height="8" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.5" />
      <rect x="64" y="4" width="14" height="8" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.5" />
      {/* Door leaf */}
      <line x1="16" y1="8" x2="16" y2="40" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      {/* Dashed 90-degree swing arc */}
      <path d="M16 40 A 32 32 0 0 0 48 8" stroke="currentColor" strokeWidth="1.4" strokeDasharray="3 3" />
    </svg>
  );
}

/** Architectural top-down Mounted Whiteboard / Screen SVG */
export function BoardMountSvg() {
  return (
    <svg
      viewBox="0 0 200 32"
      fill="none"
      className="pointer-events-none h-full w-full"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden
    >
      {/* Wall brackets */}
      <rect x="32" y="3" width="10" height="5" rx="1" fill="currentColor" fillOpacity="0.5" />
      <rect x="158" y="3" width="10" height="5" rx="1" fill="currentColor" fillOpacity="0.5" />
      {/* Board frame */}
      <rect x="10" y="8" width="180" height="12" rx="2" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="2" />
      {/* Marker tray */}
      <rect x="64" y="20" width="72" height="5" rx="1.5" fill="currentColor" fillOpacity="0.45" />
    </svg>
  );
}
