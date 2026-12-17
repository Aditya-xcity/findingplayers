// Activity tab: newest-first timeline of what happened in the team.
import React from "react";
import { api } from "../../api/client.js";
import { StateBox, useLoad } from "../../components/common.jsx";
import ActivityList from "./ActivityList.jsx";
import useWorkspaceRealtime from "./useWorkspaceRealtime.js";

export default function Activity({ teamId }) {
  const { data, loading, error, reload } = useLoad(() => api.get(`/teams/${teamId}/activity`, { limit: 100 }), [teamId]);
  useWorkspaceRealtime(teamId, ["activity_log"], reload);
  const list = data || [];
  return (
    <StateBox loading={loading} error={error} onRetry={reload} empty={list.length === 0} emptyText="No activity yet.">
      <ActivityList items={list} />
    </StateBox>
  );
}
