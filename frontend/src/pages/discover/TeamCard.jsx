// One team in the results grid (same markup/classes as the original prototype card).
import React from "react";
import { joinState, plural } from "./format.js";

export default function TeamCard({ team, status, onRequest, onOpen }) {
  const join = joinState(team, status);
  return (
    <section className="panel discover-team-card">
      <div className="team-card-heading">
        <div className="team-avatar">{team.initials}</div>
        <div><b>{team.name}</b><small>{team.event_type} · {team.member_count} of {team.capacity} members</small></div>
        <span className="dc-match" title={team.match_reason || "Compatibility with your profile"}>{team.match_score}% match</span>
      </div>
      <div className="tag-list">{team.skills.map(s => <span key={s}>{s}</span>)}</div>
      <div className="team-card-footer">
        <small>{plural(team.open_roles, "role")} open · {plural(team.open_slots, "spot")} left</small>
        <button className="small-outline" disabled={join.disabled} onClick={onRequest}>{join.label}</button>
      </div>
      {team.viewer?.invitation_status === "pending" && <small className="dc-note">You have a pending invitation from this team.</small>}
      <button className="card-open-overlay" onClick={onOpen} aria-label={`Open ${team.name}`} />
    </section>
  );
}
