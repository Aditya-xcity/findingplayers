// My Teams tab: Joined / Created teams with a management panel, and the Requests tab.
import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { api } from "../api/client.js";
import { StateBox, useLoad } from "../components/common.jsx";
import RequestsTab from "./myteams/RequestsTab.jsx";
import TeamFormModal from "./myteams/TeamFormModal.jsx";
import TeamList from "./myteams/TeamList.jsx";
import TeamPanel from "./myteams/TeamPanel.jsx";
import useRequests from "./myteams/useRequests.js";
import "./MyTeams.css";

export default function MyTeams() {
  const [params, setParams] = useSearchParams();
  const wantedTeam = params.get("team") || null;
  const [tab, setTab] = useState(params.get("tab") === "requests" ? "Requests" : "Joined");
  const [selectedId, setSelectedId] = useState(wantedTeam);
  const [creating, setCreating] = useState(false);

  const teams = useLoad(() => api.get("/teams/mine", { scope: "all" }), []);
  const requests = useRequests(teams.data);

  // a link like /my-teams?team=5 opens that team on the right tab (once the list is loaded)
  useEffect(() => {
    if (!teams.data || !wantedTeam) return;
    const target = teams.data.find(t => String(t.id) === wantedTeam);
    if (target && params.get("tab") !== "requests") setTab(target.viewer.role === "owner" ? "Created" : "Joined");
  }, [teams.data, wantedTeam]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = teams.data || [];
  const shown = tab === "Created" ? all.filter(t => t.viewer.role === "owner") : all.filter(t => t.viewer.role !== "owner");
  const activeId = shown.find(t => String(t.id) === String(selectedId))?.id || shown[0]?.id || null;

  const select = id => { setSelectedId(id); if (params.get("team")) setParams({}, { replace: true }); };
  const refreshAll = () => { teams.reload(); requests.reload(); };

  const created = team => { setTab("Created"); setSelectedId(team.id); refreshAll(); };
  const gone = () => { setSelectedId(null); refreshAll(); };

  const label = name => name === "Requests" && requests.pendingCount > 0 ? `Requests (${requests.pendingCount})` : name;

  return (
    <div className="page-content">
      <div className="page-heading teams-page-heading">
        <div><h1>My Teams</h1><p>Manage your groups, team members, tasks and decisions.</p></div>
        <button className="primary-button" onClick={() => setCreating(true)}><Plus size={15} /> Create team</button>
      </div>

      <div className="segmented myteams-tabs">
        {["Joined", "Created", "Requests"].map(x => (
          <button key={x} className={tab === x ? "selected" : ""} onClick={() => setTab(x)}>{label(x)}</button>
        ))}
      </div>

      {tab === "Requests" ? (
        <RequestsTab requests={requests} onChanged={teams.reload} />
      ) : (
        <div className="myteams-layout">
          <TeamList title={tab === "Created" ? "Teams you created" : "Your teams"} teams={shown} activeId={activeId}
            onSelect={select} loading={teams.loading && !teams.data} error={teams.error} onRetry={teams.reload} />
          {activeId ? (
            <TeamPanel key={activeId} teamId={activeId} onChanged={refreshAll} onGone={gone} />
          ) : (
            <section className="panel team-workspace">
              <StateBox loading={teams.loading && !teams.data} error={teams.error} empty emptyText={
                tab === "Created" ? "You have not created a team yet. Use \"Create team\" to start one."
                  : "You have not joined a team yet. Find one in Discover or ask a team to invite you."} />
            </section>
          )}
        </div>
      )}

      {creating && <TeamFormModal team={null} onClose={() => setCreating(false)} onSaved={created} />}
    </div>
  );
}
