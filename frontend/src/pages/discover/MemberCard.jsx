// One person in the Members grid.
import React from "react";
import { Avatar } from "../../components/common.jsx";

export default function MemberCard({ person, onInvite, onOpen }) {
  const available = person.availability === "available";
  return (
    <div className="panel member-card">
      <div className="member-head">
        <Avatar initials={person.initials} />
        <div><b>{person.name}</b><small>{[person.course || "Student", person.college, person.semester && `Sem ${person.semester}`].filter(Boolean).join(" · ")}</small></div>
        <span className={`presence ${available ? "online" : ""}`}>{available ? "Available" : "Busy"}</span>
      </div>
      <div className="tag-list">{person.skills.slice(0, 6).map(s => <span key={s}>{s}</span>)}</div>
      <div className="member-foot">
        <span>{person.cgpa != null && `CGPA ${person.cgpa} · `}{person.interests.slice(0, 3).join(" · ") || person.experience_level}</span>
        <span className="dc-match" title={person.match_reason || "Compatibility with your teams"}>{person.match_score}% match</span>
      </div>
      <div className="dc-actions">
        <button className="small-outline" onClick={onOpen}>View profile</button>
        <button className="small-outline" onClick={onInvite}>Invite to my team</button>
      </div>
    </div>
  );
}
