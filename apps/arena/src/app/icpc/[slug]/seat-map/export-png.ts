import {
  DEFAULT_CANVAS_HEIGHT,
  DEFAULT_CANVAS_WIDTH,
  defaultCanvasItemSize,
  ensureCanvasLab,
  inferLandmarkType,
  type BlueprintSeat,
  type LabBlueprint,
  type SeatMapTeam,
} from "@/lib/icpc-seat-map";

const MAX_PNG_PIXELS = 16_000_000;

function drawTruncatedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
) {
  if (ctx.measureText(text).width <= maxWidth) {
    ctx.fillText(text, x, y);
    return;
  }
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  ctx.fillText(`${trimmed}…`, x, y);
}

/** Render the active lab blueprint to a crisp PNG (capped for mobile safety) and download. */
export async function downloadLabPng(
  rawLab: LabBlueprint,
  teamBySeatId: ReadonlyMap<string, SeatMapTeam>,
  contestTitle?: string,
): Promise<void> {
  const lab = ensureCanvasLab(rawLab);
  const worldW = lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH;
  const worldH = lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT;
  const headerH = 56;
  const pad = 24;
  const baseW = worldW + pad * 2;
  const baseH = worldH + headerH + pad * 2;
  const maxScale = Math.sqrt(MAX_PNG_PIXELS / Math.max(1, baseW * baseH));
  const scale = Math.max(1, Math.min(2, maxScale));

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(baseW * scale);
  canvas.height = Math.round(baseH * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable.");

  ctx.scale(scale, scale);

  // Crisp light printable background
  ctx.fillStyle = "#f5f0e3";
  ctx.fillRect(0, 0, baseW, baseH);

  // Header
  ctx.fillStyle = "#0b1f4b";
  ctx.font = "bold 20px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textBaseline = "middle";
  const heading = contestTitle ? `${contestTitle} — ${lab.name}` : lab.name;
  ctx.fillText(heading, pad, pad + 18);

  const activeCount = lab.seats.filter((s) => s.kind === "seat" && !s.blocked).length;
  const seatedCount = teamBySeatId.size;
  ctx.fillStyle = "#475569";
  ctx.font = "12px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillText(
    `${activeCount} active PCs · ${seatedCount} seated · ${lab.occupancyMode === "individual" ? "Individual" : "Team"} mode`,
    pad,
    pad + 40,
  );

  // World plane
  const ox = pad;
  const oy = pad + headerH;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(ox, oy, worldW, worldH);
  ctx.strokeStyle = "#13162b";
  ctx.lineWidth = 2;
  ctx.strokeRect(ox, oy, worldW, worldH);

  // Optional background floor plan image
  if (lab.floorPlanDataUrl) {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Image load failed"));
        el.src = lab.floorPlanDataUrl!;
      });
      const ratio = Math.min(worldW / (img.width || 1), worldH / (img.height || 1));
      const dw = img.width * ratio;
      const dh = img.height * ratio;
      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.drawImage(img, ox + (worldW - dw) / 2, oy + (worldH - dh) / 2, dw, dh);
      ctx.restore();
    } catch {
      // Skip broken floor plan image cleanly
    }
  }

  // Draw non-seats first, then seats on top
  const ordered = [...lab.seats].sort((a, b) => (a.kind === "seat" ? 1 : 0) - (b.kind === "seat" ? 1 : 0));

  for (const item of ordered) {
    drawItem(ctx, item, ox, oy, teamBySeatId.get(item.id));
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Failed to encode PNG image.");
  const url = URL.createObjectURL(blob);
  const slugName =
    lab.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "lab";
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slugName}-seat-map.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function drawItem(
  ctx: CanvasRenderingContext2D,
  item: BlueprintSeat,
  ox: number,
  oy: number,
  team?: SeatMapTeam,
) {
  const dims = defaultCanvasItemSize(item.kind, item.orientation, item.landmarkType);
  const x = ox + (item.x ?? 0);
  const y = oy + (item.y ?? 0);
  const w = item.w ?? dims.w;
  const h = item.h ?? dims.h;

  ctx.save();
  const rot = item.rotation ?? 0;
  if (rot) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    ctx.translate(cx, cy);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }
  if (item.kind === "seat") {
    ctx.fillStyle = item.blocked ? "#e5e7eb" : team ? "#e0f2fe" : "#ffffff";
    ctx.strokeStyle = item.blocked ? "#94a3b8" : team ? "#0085ca" : "#13162b";
    ctx.lineWidth = 2;
    if (item.blocked) ctx.setLineDash([4, 3]);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);

    // Top-down Monitor bezel (front/top edge in item local space)
    ctx.fillStyle = item.blocked ? "#94a3b8" : team ? "#0085ca" : "#334155";
    const monLen = Math.min(36, w - 16);
    ctx.fillRect(x + (w - monLen) / 2, y - 4, monLen, 5);

    // Top-down Chair silhouette(s) (back/bottom edge in item local space)
    if (!item.blocked) {
      const chairCount = Math.max(1, Math.min(3, item.seatCount ?? 1));
      ctx.fillStyle = team ? "#bae6fd" : "#e2e8f0";
      ctx.strokeStyle = team ? "#0085ca" : "#475569";
      ctx.lineWidth = 1.5;
      for (let i = 0; i < chairCount; i++) {
        const offset = (i - (chairCount - 1) / 2) * 18;
        ctx.beginPath();
        ctx.arc(x + w / 2 + offset, y + h + 1, 5, 0, Math.PI);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Seat label
    ctx.fillStyle = "#0b1f4b";
    ctx.font = "bold 11px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    drawTruncatedText(ctx, item.label, x + 7, y + 9, w - 14);

    // Team / status
    ctx.font = team
      ? "bold 12px ui-monospace, SFMono-Regular, Menlo, monospace"
      : "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillStyle = item.blocked ? "#64748b" : team ? "#13162b" : "#94a3b8";
    const sub = item.blocked ? "BLOCKED" : team ? team.name : "OPEN";
    drawTruncatedText(ctx, sub, x + 7, y + 28, w - 14);
  } else {
    const lmType = item.kind === "landmark" ? inferLandmarkType(item) : null;
    if (item.kind === "desk") {
      ctx.fillStyle = "#fef3c7";
      ctx.strokeStyle = "#b45309";
    } else if (lmType === "wall" || lmType === "pillar") {
      ctx.fillStyle = "#1e293b";
      ctx.strokeStyle = "#0f172a";
    } else if (lmType === "board") {
      ctx.fillStyle = "#0b1f4b";
      ctx.strokeStyle = "#0b1f4b";
    } else if (lmType === "door") {
      ctx.fillStyle = "#d1fae5";
      ctx.strokeStyle = "#059669";
    } else if (lmType === "proctor") {
      ctx.fillStyle = "#ede9fe";
      ctx.strokeStyle = "#5b4b9a";
    } else {
      ctx.fillStyle = "#f1f5f9";
      ctx.strokeStyle = "#475569";
    }
    ctx.lineWidth = 2;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);

    if (w >= 44) {
      ctx.fillStyle =
        lmType === "wall" || lmType === "pillar" || lmType === "board" ? "#ffffff" : "#13162b";
      ctx.font = "bold 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      drawTruncatedText(ctx, item.label.toUpperCase(), x + w / 2, y + h / 2, w - 10);
    }
  }
  ctx.restore();
}
