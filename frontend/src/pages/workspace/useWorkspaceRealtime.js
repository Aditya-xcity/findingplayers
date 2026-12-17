// Realtime is a refresh signal, not a new source of authorization.
// Subscribe only to the selected team's INSERT/UPDATE records. Deletes are
// unfilterable in Postgres Changes, and other users' ballots remain unpublished.
import { useEffect, useRef } from "react";
import { supabase } from "../../api/supabase.js";

let nextChannelId = 0;
export default function useWorkspaceRealtime(teamId, tables, reload) {
  const reloadRef = useRef(reload);
  useEffect(() => { reloadRef.current = reload; }, [reload]);
  const tableKey = tables.join(",");

  useEffect(() => {
    if (!supabase) return;
    let stopped = false, refreshTimer;
    const refresh = () => {
      if (stopped || document.hidden) return;
      // One mutation can change several tables; coalesce closely spaced events.
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        if (!stopped && !document.hidden) reloadRef.current({ background: true });
      }, 250);
    };
    let channel = null;
    // Cross-team overview uses polling instead of subscribing to unfiltered data.
    if (teamId && tableKey) {
      channel = supabase.channel(`workspace-${teamId}-${++nextChannelId}`);
      for (const table of tableKey.split(",")) {
        for (const event of ["INSERT", "UPDATE"]) {
          channel.on("postgres_changes", {
            event, schema: "public", table, filter: `team_id=eq.${teamId}`,
          }, refresh);
        }
      }
      channel.subscribe(status => {
        if (status === "SUBSCRIBED") refresh();
      });
    }
    // This also refreshes totals after other members vote, deadlines pass and
    // deleted records disappear. RLS is checked afresh each time.
    const intervalId = setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      clearTimeout(refreshTimer);
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", refresh);
      if (channel) supabase.removeChannel(channel).catch(() => {});
    };
  }, [teamId, tableKey]);
}
