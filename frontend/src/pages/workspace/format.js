// Small display helpers for the Workspace tab.

/** "2026-12-31" -> "31 Dec 2026" (date-only strings are parsed as local dates, not UTC). */
export function fmtDate(value) {
  if (!value) return "No date";
  const [y, m, d] = String(value).slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Server datetimes are naive local time ("2026-12-31T18:30:00"). */
export function fmtDateTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** "5 min ago" style label. */
export function timeAgo(value) {
  if (!value) return "";
  const mins = Math.round((Date.now() - new Date(value).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`;
  return fmtDateTime(value);
}

export const STATUS_LABEL = { todo: "To do", in_progress: "In progress", done: "Done" };
export const PRIORITY_LABEL = { low: "Low", medium: "Medium", high: "High" };

/** Readable sentence for an activity row. The server already writes a detail text, so we only add a verb fallback. */
export function activityText(item) {
  if (item.detail) return item.detail;
  return item.action.replace(/_/g, " ");
}
