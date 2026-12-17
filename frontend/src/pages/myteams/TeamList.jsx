// Left column: the teams for the selected tab (Joined / Created).
import React from "react";
import { StateBox } from "../../components/common.jsx";

export default function TeamList({ title, teams, activeId, onSelect, loading, error, onRetry }) {
  return (
    <section className="panel team-sidebar">
      <h3>{title}</h3>
      <StateBox loading={loading} error={error} onRetry={onRetry} empty={teams.length === 0}
        emptyText="No teams here yet.">
        {teams.map(team => (
          <button key={team.id} className={`team-side-item ${activeId === team.id ? "chosen" : ""}`} onClick={() => onSelect(team.id)}>
            <div className="team-avatar">{team.initials}</div>
            <div><b>{team.name}</b><small>{team.member_count} members · {team.event_type}</small></div>
          </button>
        ))}
      </StateBox>
    </section>
  );
}
