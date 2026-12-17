// Overview sub-tab: real numbers from the team detail.
import React from "react";
import { useNavigate } from "react-router-dom";
import { TagList } from "../../components/common.jsx";

export default function Overview({ team }) {
  const navigate = useNavigate();
  const openRequirements = team.requirements.filter(r => r.is_open);
  const percent = Math.min(100, Math.round((team.member_count / team.capacity) * 100));

  return (
    <div className="overview-content">
      <div className="progress-title"><b>Team size</b><span>{team.member_count} of {team.capacity} places filled</span></div>
      <div className="progress-track"><span style={{ width: `${percent}%` }} /></div>

      <p className="mt-description">{team.description}</p>
      {team.event_name && <p className="muted-small mt-event">Event: {team.event_name}</p>}
      <TagList items={team.skills} />

      <div className="overview-cards">
        <div className="sub-panel">
          <div className="sub-panel-head"><h3>Recruitment</h3></div>
          <div className="mt-stat-line"><span>Status</span><b>{team.is_recruiting ? "Recruiting" : "Not recruiting"}</b></div>
          <div className="mt-stat-line"><span>Open spots</span><b>{team.open_slots}</b></div>
          <div className="mt-stat-line"><span>Open roles</span><b>{openRequirements.length}</b></div>
          <div className="mt-stat-line"><span>Urgent requests</span><b>{team.emergency.length}</b></div>
        </div>
        <div className="sub-panel">
          <div className="sub-panel-head"><h3>Your access</h3></div>
          <div className="mt-stat-line"><span>Your role</span><b className="mt-capitalize">{team.my_role}</b></div>
          <div className="mt-stat-line"><span>Owner</span><b>{team.owner.name}</b></div>
          <button className="outline-wide" onClick={() => navigate(`/workspace?team=${team.id}`)}>Open workspace</button>
        </div>
      </div>
    </div>
  );
}
