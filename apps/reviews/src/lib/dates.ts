/** "18 Oct 2026, 19:05" in Amman time, for logs and lecture details (the server itself runs in UTC). */
export function ammanDateTime(d: Date) {
  return d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Amman" });
}
