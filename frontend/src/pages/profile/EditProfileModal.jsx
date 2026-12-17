// Edit-profile modal: every editable field, skill chips with proficiency (names suggested from /skills), interests.
import React, { useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { api } from "../../api/client.js";
import { FieldError, Modal } from "../../components/common.jsx";

const LEVELS = ["beginner", "intermediate", "advanced"];

export default function EditProfileModal({ profile, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: profile.name || "", username: profile.username || "", college: profile.college || "", semester: String(profile.semester ?? ""), cgpa: String(profile.cgpa ?? ""), leetcode_id: profile.leetcode_id || "", course: profile.course || "", location: profile.location || "", bio: profile.bio || "",
    github_url: profile.github_url || "", linkedin_url: profile.linkedin_url || "", portfolio_url: profile.portfolio_url || "",
    experience_level: profile.experience_level, exp_yrs: String(profile.exp_yrs ?? 0),
    achievements: profile.achievements || "", preferred_events: profile.preferred_events || "",
  });
  const [skills, setSkills] = useState(profile.skills.map(s => ({ ...s })));
  const [interests, setInterests] = useState(profile.interests.join(", "));
  const [skillText, setSkillText] = useState("");
  const [skillLevel, setSkillLevel] = useState("intermediate");
  const [suggestions, setSuggestions] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const set = key => e => setForm(f => ({ ...f, [key]: e.target.value }));

  // Suggest skill names while typing (small delay so we do not call the API on every key).
  useEffect(() => {
    const q = skillText.trim();
    if (!q) { setSuggestions([]); return undefined; }
    const timer = setTimeout(() => {
      api.get("/skills", { q }).then(rows => setSuggestions(rows.map(r => r.name)), () => setSuggestions([]));
    }, 200);
    return () => clearTimeout(timer);
  }, [skillText]);

  const addSkill = (name = skillText) => {
    const value = name.trim();
    if (value && !skills.some(s => s.name.toLowerCase() === value.toLowerCase())) {
      setSkills(list => [...list, { name: value, proficiency: skillLevel }]);
    }
    setSkillText("");
  };

  const submit = async e => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const saved = await api.put("/profile", {
        ...form,
        exp_yrs: form.exp_yrs === "" ? 0 : Number(form.exp_yrs),
        cgpa: form.cgpa === "" ? null : Number(form.cgpa),
        semester: form.semester === "" ? null : Number(form.semester),
        username: form.username.trim() || null,
        skills,
        interests: interests.split(",").map(x => x.trim()).filter(Boolean),
      });
      onSaved(saved);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  };

  const text = (key, label, props = {}) => (
    <label>{label}<input value={form[key]} onChange={set(key)} {...props} /><FieldError error={error} field={key} /></label>
  );

  return (
    <Modal title="Edit your profile" onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        {text("name", "Full name", { required: true, maxLength: 100 })}
        {text("username", "Username", { maxLength: 50, pattern: "[A-Za-z0-9_]+" })}
        {text("college", "College / university", { maxLength: 150 })}
        {text("semester", "Semester", { type: "number", min: 1, max: 16 })}
        {text("cgpa", "CGPA (out of 10, optional)", { type: "number", min: 0, max: 10, step: "0.01" })}
        {text("leetcode_id", "LeetCode username", { maxLength: 100 })}
        {text("course", "Course / role", { maxLength: 120 })}
        {text("location", "Location", { maxLength: 120 })}
        <label>About you<textarea value={form.bio} onChange={set("bio")} maxLength={2000} /><FieldError error={error} field="bio" /></label>
        <label>Experience level
          <select value={form.experience_level} onChange={set("experience_level")}>{LEVELS.map(l => <option key={l}>{l}</option>)}</select>
          <FieldError error={error} field="experience_level" />
        </label>
        {text("exp_yrs", "Years of experience", { type: "number", min: 0, max: 50 })}

        <label>Skills <small>Pick a proficiency, type a name and press Add.</small>
          <div className="skill-edit-row">
            <input value={skillText} onChange={e => setSkillText(e.target.value)} placeholder="Add a skill" maxLength={80}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addSkill(); } }} />
            <select className="pf-level" value={skillLevel} onChange={e => setSkillLevel(e.target.value)} aria-label="Proficiency">
              {LEVELS.map(l => <option key={l}>{l}</option>)}
            </select>
            <button type="button" className="secondary-button" onClick={() => addSkill()}>Add</button>
          </div>
          <FieldError error={error} field="skills" />
        </label>
        {suggestions.length > 0 && (
          <div className="editable-tags">
            {suggestions.slice(0, 8).map(s => <button type="button" key={s} onClick={() => addSkill(s)}>+ {s}</button>)}
          </div>
        )}
        <div className="editable-tags">
          {skills.map(s => (
            <button type="button" key={s.name} title="Remove skill" onClick={() => setSkills(list => list.filter(x => x.name !== s.name))}>
              {s.name} · {s.proficiency} <X size={12} />
            </button>
          ))}
        </div>

        <label>Interests <small>Comma separated</small>
          <input value={interests} onChange={e => setInterests(e.target.value)} />
          <FieldError error={error} field="interests" />
        </label>
        {text("preferred_events", "Preferred events", { maxLength: 255 })}
        <label>Achievements<textarea value={form.achievements} onChange={set("achievements")} maxLength={2000} /><FieldError error={error} field="achievements" /></label>
        {text("github_url", "GitHub URL", { placeholder: "https://github.com/you" })}
        {text("linkedin_url", "LinkedIn URL", { placeholder: "https://linkedin.com/in/you" })}
        {text("portfolio_url", "Portfolio URL", { placeholder: "https://..." })}

        {error && !error.fields && <small className="field-error">{error.message}</small>}
        <button className="primary-button modal-submit" disabled={saving}><Check size={15} /> {saving ? "Saving…" : "Save profile"}</button>
      </form>
    </Modal>
  );
}
