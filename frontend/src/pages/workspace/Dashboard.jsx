// Team dashboard: progress, counts, per-member load, upcoming deadlines, open polls.
import React from "react";
import { api } from "../../api/client.js";
import { StateBox, useLoad } from "../../components/common.jsx";
import { fmtDate } from "./format.js";
import useWorkspaceRealtime from "./useWorkspaceRealtime.js";

export default function Dashboard({ teamId, goTo }) {
  const { data, loading, error, reload } = useLoad(() => api.get(`/teams/${teamId}/dashboard`), [teamId]);
  useWorkspaceRealtime(teamId, ["tasks", "polls"], reload);

  return (
    <StateBox loading={loading} error={error} onRetry={reload}>
      {data && (
        <div>
          <p className="muted-small">Team progress: {data.completion_percent}% complete</p>
          <div className="progress-track"><span style={{ width: `${data.completion_percent}%` }} /></div>

          <div className="ws-stats">
            <div><b>{data.counts.todo}</b><small>To do</small></div>
            <div><b>{data.counts.in_progress}</b><small>In progress</small></div>
            <div><b>{data.counts.done}</b><small>Done</small></div>
            <div className={data.counts.overdue ? "ws-stat-alert" : ""}><b>{data.counts.overdue}</b><small>Overdue</small></div>
            <div><b>{data.member_count}</b><small>Members</small></div>
          </div>

          <div className="ws-two-col">
            <section className="sub-panel">
              <div className="sub-panel-head"><h3>Workload by member</h3></div>
              {data.by_member.map(m => (
                <div className="deadline-item" key={m.user.id}>
                  <div><b>{m.user.name}</b><small>{m.done} of {m.assigned} tasks done</small></div>
                  <span>{m.assigned} assigned</span>
                </div>
              ))}
            </section>

            <section className="sub-panel">
              <div className="sub-panel-head"><h3>Upcoming deadlines (7 days)</h3></div>
              {data.upcoming.length === 0 && <p className="muted-small">No deadlines coming up.</p>}
              {data.upcoming.map(t => (
                <div className="deadline-item" key={t.id}>
                  <div><b>{t.title}</b><small>{t.assignee ? t.assignee.name : "Unassigned"}</small></div>
                  <span>{fmtDate(t.due_date)}</span>
                </div>
              ))}
              <button className="small-outline ws-link-btn" onClick={() => goTo("Polls")}>
                {data.open_polls} open {data.open_polls === 1 ? "poll" : "polls"}
              </button>
            </section>
          </div>
        </div>
      )}
    </StateBox>
  );
}
