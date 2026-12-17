// Left filter column. Edits a draft; "Apply filters" pushes it to the page, "Clear" resets both.
import React, { useState } from "react";
import { SlidersHorizontal } from "lucide-react";

export const EMPTY_FILTERS = { event_type: "", availability: "", role: "", experience: "", available: false, skills: [], min_cgpa: "", college: "", semester: "", proficiency: "" };
const EVENT_TYPES = ["Hackathon", "Project", "Competition", "Research"];

export default function FilterPanel({ mode, applied, skillOptions, onApply, onClear }) {
  const [draft, setDraft] = useState(applied);
  const [extra, setExtra] = useState("");
  const set = (k, v) => setDraft(d => ({ ...d, [k]: v }));
  const toggleSkill = s => set("skills", draft.skills.includes(s) ? draft.skills.filter(x => x !== s) : [...draft.skills, s]);
  const addSkill = e => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const s = extra.trim();
    if (s && !draft.skills.some(x => x.toLowerCase() === s.toLowerCase())) set("skills", [...draft.skills, s]);
    setExtra("");
  };
  const options = [...new Set([...draft.skills, ...skillOptions])].slice(0, 14);

  return (
    <aside className="panel filter-panel">
      <div className="filter-heading">
        <h3><SlidersHorizontal size={15} /> Filters</h3>
        <button onClick={() => { setDraft(EMPTY_FILTERS); onClear(); }}>Clear</button>
      </div>

      <b className="filter-label">Skill</b>
      {options.length === 0 && <small className="dc-note">Skills appear once results load.</small>}
      {options.map(s => (
        <label className="check-option" key={s}>
          <input type="checkbox" checked={draft.skills.includes(s)} onChange={() => toggleSkill(s)} /><span>{s}</span>
        </label>
      ))}
      <input className="dc-input" value={extra} onChange={e => setExtra(e.target.value)} onKeyDown={addSkill}
        placeholder="Add skill + Enter" aria-label="Add skill filter" />

      {mode === "teams" && <>
        <div className="filter-divider" />
        <b className="filter-label">Event type</b>
        <select className="dc-input" value={draft.event_type} onChange={e => set("event_type", e.target.value)} aria-label="Event type">
          <option value="">Any type</option>
          {EVENT_TYPES.map(t => <option key={t}>{t}</option>)}
        </select>
        <b className="filter-label dc-gap">Availability</b>
        <select className="dc-input" value={draft.availability} onChange={e => set("availability", e.target.value)} aria-label="Availability">
          <option value="">Any</option>
          <option value="open">Open spots</option>
          <option value="full">Full</option>
        </select>
        <b className="filter-label dc-gap">Required role</b>
        <input className="dc-input" value={draft.role} onChange={e => set("role", e.target.value)}
          placeholder="e.g. Backend" aria-label="Required role" />
      </>}

      {mode === "members" && <>
        <div className="filter-divider" />
        <b className="filter-label">Experience</b>
        <select className="dc-input" value={draft.experience} onChange={e => set("experience", e.target.value)} aria-label="Experience">
          <option value="">Any level</option>
          <option value="beginner">Beginner</option>
          <option value="intermediate">Intermediate</option>
          <option value="advanced">Advanced</option>
        </select>
        <b className="filter-label dc-gap">Skill proficiency</b>
        <select className="dc-input" value={draft.proficiency} onChange={e => set("proficiency", e.target.value)} aria-label="Skill proficiency">
          <option value="">Any level</option>
          <option value="beginner">Beginner</option>
          <option value="intermediate">Intermediate</option>
          <option value="advanced">Advanced</option>
        </select>
        <b className="filter-label dc-gap">Minimum CGPA (out of 10)</b>
        <input className="dc-input" type="number" min="0" max="10" step="0.1" value={draft.min_cgpa} onChange={e => set("min_cgpa", e.target.value)} aria-label="Minimum CGPA" />
        <b className="filter-label dc-gap">College</b>
        <input className="dc-input" value={draft.college} onChange={e => set("college", e.target.value)} aria-label="College" />
        <b className="filter-label dc-gap">Semester</b>
        <input className="dc-input" type="number" min="1" max="20" value={draft.semester} onChange={e => set("semester", e.target.value)} aria-label="Semester" />
        <label className="check-option">
          <input type="checkbox" checked={draft.available} onChange={e => set("available", e.target.checked)} /><span>Available only</span>
        </label>
      </>}

      <button className="outline-wide apply-filters" onClick={() => onApply(draft)}>Apply filters</button>
    </aside>
  );
}
