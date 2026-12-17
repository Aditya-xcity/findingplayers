// Cross-team overview shown when no team is selected: my tasks, deadlines, open polls, recent activity.
import React from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client.js";
import { StateBox, useLoad } from "../../components/common.jsx";
import ActivityList from "./ActivityList.jsx";
import { fmtDate } from "./format.js";
import useWorkspaceRealtime from "./useWorkspaceRealtime.js";

export default function Summary({ onOpenTeam }) {
  const { data, loading, error, reload } = useLoad(() => api.get("/workspace/summary"), []);
  useWorkspaceRealtime(null, [], reload);

  return (
    <StateBox loading={loading} error={error} onRetry={reload}>
      {data && (
        <div className="ws-summary-grid">
          <section className="sub-panel">
            <div className="sub-panel-head"><h3>My tasks ({data.my_tasks.length})</h3></div>
            {data.my_tasks.length === 0 && <p className="muted-small">Nothing assigned to you. Nice.</p>}
            {data.my_tasks.map(t => (
              <button key={t.id} className="task-full-row" onClick={() => onOpenTeam(t.team.id, "Tasks")}>
                <span className="task-check" />
                <span><b>{t.title}</b><small>{t.team.name} · {fmtDate(t.due_date)}{t.is_overdue ? " · Overdue" : ""}</small></span>
              </button>
            ))}
          </section>

          <section className="sub-panel">
            <div className="sub-panel-head"><h3>Upcoming deadlines</h3></div>
            {data.upcoming_deadlines.length === 0 && <p className="muted-small">No deadlines in the next 7 days.</p>}
            {data.upcoming_deadlines.map(t => (
              <div className="deadline-item" key={t.id}>
                <div><b>{t.title}</b><small>{t.team.name}{t.assignee ? ` · ${t.assignee.name}` : ""}</small></div>
                <span>{fmtDate(t.due_date)}</span>
              </div>
            ))}
          </section>

          <section className="sub-panel">
            <div className="sub-panel-head"><h3>Open polls ({data.open_polls.length})</h3></div>
            {data.open_polls.length === 0 && <p className="muted-small">No open polls.</p>}
            {data.open_polls.map(p => (
              <button key={p.id} className="task-full-row" onClick={() => onOpenTeam(p.team.id, "Polls")}>
                <span><b>{p.question}</b><small>{p.team.name} · {p.total_votes} votes{p.my_vote_option_id ? " · You voted" : " · Not voted yet"}</small></span>
              </button>
            ))}
          </section>

          <section className="sub-panel">
            <div className="sub-panel-head"><h3>Recent activity</h3></div>
            {data.recent_activity.length === 0 && <p className="muted-small">No activity yet.</p>}
            <ActivityList items={data.recent_activity} showTeam />
          </section>
        </div>
      )}
      <p className="muted-small ws-hint">Pick a team above to open its dashboard, tasks, polls and announcements. <Link to="/my-teams">Manage teams</Link></p>
    </StateBox>
  );
}
