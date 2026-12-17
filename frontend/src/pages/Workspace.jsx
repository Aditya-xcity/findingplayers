// Workspace tab: the collaboration hub. Pick a team (?team=<id>) to see its dashboard, tasks, polls,
// announcements and activity. With no team selected, show a summary across all my teams.
import React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client.js";
import { StateBox, useLoad } from "../components/common.jsx";
import Activity from "./workspace/Activity.jsx";
import Announcements from "./workspace/Announcements.jsx";
import Dashboard from "./workspace/Dashboard.jsx";
import Polls from "./workspace/Polls.jsx";
import Summary from "./workspace/Summary.jsx";
import Tasks from "./workspace/Tasks.jsx";
import "./Workspace.css";

const SUBTABS = ["Dashboard", "Tasks", "Polls", "Announcements", "Activity"];

export default function Workspace() {
  const [params, setParams] = useSearchParams();
  const teamId = params.get("team") || null;
  const requestedTab = params.get("tab");
  const tab = SUBTABS.includes(requestedTab) ? requestedTab : "Dashboard";

  const teams = useLoad(() => api.get("/teams/mine", { scope: "all" }), []);
  const list = teams.data || [];
  const team = list.find(t => String(t.id) === teamId);

  const open = (id, nextTab) => {
    const next = {};
    if (id) next.team = String(id);
    if (id && nextTab) next.tab = nextTab;
    setParams(next);
  };

  // Empty state: no teams (or the team list could not be loaded).
  if (!teams.loading && (teams.error || list.length === 0)) {
    return (
      <div className="page-content">
        <div className="page-heading"><div><h1>Workspace</h1><p>Tasks, polls and announcements for your teams.</p></div></div>
        <div className="empty-state ws-empty">
          <b>Join or create a team to use the workspace</b>
          <p>{teams.error ? "We could not load your teams right now. " : ""}Find a team in <Link to="/discover">Discover</Link> or start one in <Link to="/my-teams">My Teams</Link>.</p>
          {teams.error && <button className="small-outline" onClick={teams.reload}>Retry</button>}
        </div>
      </div>
    );
  }

  return (
    <div className="page-content">
      <div className="page-heading">
        <div><h1>Workspace</h1><p>Tasks, polls and announcements for your teams.</p></div>
        <select className="ws-team-picker" aria-label="Select team" value={team ? team.id : ""}
          onChange={e => open(e.target.value || null)}>
          <option value="">All my teams (overview)</option>
          {list.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>

      <StateBox loading={teams.loading}>
        {!team ? (
          <section className="panel ws-panel">
            {teamId && <p className="muted-small ws-hint">That team is not one of your joined teams, showing the overview instead.</p>}
            <Summary onOpenTeam={open} />
          </section>
        ) : (
          <section className="panel team-workspace">
            <div className="workspace-heading">
              <div><h2>{team.name}</h2><p>{team.member_count} members · {team.event_type} team · your role: {team.viewer?.role}</p></div>
            </div>
            <div className="segmented workspace-tabs">
              {SUBTABS.map(s => <button key={s} className={tab === s ? "selected" : ""} onClick={() => open(team.id, s)}>{s}</button>)}
            </div>
            {tab === "Dashboard" && <Dashboard teamId={team.id} goTo={t => open(team.id, t)} />}
            {tab === "Tasks" && <Tasks teamId={team.id} role={team.viewer?.role} />}
            {tab === "Polls" && <Polls teamId={team.id} role={team.viewer?.role} />}
            {tab === "Announcements" && <Announcements teamId={team.id} role={team.viewer?.role} />}
            {tab === "Activity" && <Activity teamId={team.id} />}
          </section>
        )}
      </StateBox>
    </div>
  );
}
