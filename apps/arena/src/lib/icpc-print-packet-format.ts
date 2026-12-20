// Pure, dependency-free print packet formatting helpers (shared by client PrintPacketView & server PDF builder).

/**
 * Format the desk badge on the outer cover page.
 * Returns `null` when `hideLabSeat` is true so the entire desk block is omitted.
 */
export function formatPacketDeskLabel(
  lab: string | null | undefined,
  seat: string | null | undefined,
  hideLabSeat: boolean,
): string | null {
  if (hideLabSeat) return null;
  const cleanLab = lab?.trim() || "";
  const cleanSeat = seat?.trim() || "";
  if (cleanLab && cleanSeat) return `${cleanLab} · ${cleanSeat}`;
  if (cleanLab) return cleanLab;
  if (cleanSeat) return cleanSeat;
  return "Unassigned Lab · Unassigned Seat";
}

/**
 * Format the compact Lab / Seat text on the confidential credentials page header.
 * Returns `null` when `hideLabSeat` is true.
 */
export function formatPacketHeaderLocation(
  lab: string | null | undefined,
  seat: string | null | undefined,
  hideLabSeat: boolean,
): string | null {
  if (hideLabSeat) return null;
  const cleanLab = lab?.trim() || "";
  const cleanSeat = seat?.trim() || "";
  if (cleanLab && cleanSeat) return `${cleanLab} / ${cleanSeat}`;
  if (cleanLab) return cleanLab;
  if (cleanSeat) return cleanSeat;
  return "— / —";
}

/** Format watermark text for inside pages, omitting lab/seat when hidden or empty. */
export function formatPacketWatermark(
  teamName: string,
  lab: string | null | undefined,
  seat: string | null | undefined,
  hideLabSeat: boolean,
): string {
  const parts = [teamName.trim().toUpperCase() || "TEAM"];
  if (!hideLabSeat) {
    const cleanLab = lab?.trim();
    const cleanSeat = seat?.trim();
    if (cleanLab) parts.push(cleanLab.toUpperCase());
    if (cleanSeat) parts.push(cleanSeat.toUpperCase());
  }
  return parts.join(" · ");
}
