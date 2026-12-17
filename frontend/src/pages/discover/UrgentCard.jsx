// One urgent (emergency) opening.
import React from "react";
import { Zap } from "lucide-react";
import { plural, timeLeft } from "./format.js";

export default function UrgentCard({ item, status, onApply }) {
  const pending = (status || item.viewer?.application_status) === "pending";
  return (
    <div className="panel urgent-opening-card">
      <div className="inline-heading"><Zap size={17} /><b>Urgent opening</b></div>
      <h3>{item.title}</h3>
      <p>{item.team.name} · needs {item.role_needed} · {plural(item.slots, "spot")} · {timeLeft(item.deadline)}</p>
      {item.description && <p className="dc-desc">{item.description}</p>}
      {item.minimum_cgpa != null && <p className="dc-desc">Minimum CGPA: {item.minimum_cgpa}/10</p>}
      <div className="tag-list">{item.skills.map(x => <span key={x}>{x}</span>)}</div>
      <button className="outline-wide" disabled={pending} onClick={onApply}>{pending ? "Application pending" : "Apply"}</button>
    </div>
  );
}
