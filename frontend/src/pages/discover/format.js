// Small helpers shared by the Discover components.

/** Label + disabled flag for a team card's join button. */
export function joinState(team, status) {
  const s = status || team.viewer?.application_status;
  if (s === "pending") return { label: "Pending", disabled: true };
  if (team.is_recruiting === false) return { label: "Not recruiting", disabled: true };
  if (team.open_slots === 0) return { label: "Team full", disabled: true };
  return { label: s === "rejected" || s === "withdrawn" ? "Apply again" : "Request join", disabled: false };
}

/** "2 days left", "5 hours left", ... from an ISO deadline. */
export function timeLeft(iso) {
  const ms = new Date(iso).getTime() - Date.now();
  if (Number.isNaN(ms)) return "";
  if (ms <= 0) return "Deadline passed";
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${Math.max(mins, 1)} min left`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"} left`;
  return `${Math.floor(hours / 24)} days left`;
}

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
