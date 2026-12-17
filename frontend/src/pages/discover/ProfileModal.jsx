// Member profile popup. Card data is shown at once; GET /users/<id> adds the rest (tolerates failure).
import React from "react";
import { api } from "../../api/client.js";
import { Avatar, Modal, TagList, useLoad } from "../../components/common.jsx";

export default function ProfileModal({ person, onClose, onInvite }) {
  const { data, loading, error } = useLoad(() => api.get(`/users/${person.id}`), [person.id]);
  const p = { ...person, ...(data || {}) };
  const skills = (p.skills || []).map(s => (typeof s === "string" ? s : s.name));

  return (
    <Modal title={p.name} onClose={onClose}>
      <div className="member-head">
        <Avatar initials={person.initials} photo={p.photo_url} />
        <div><b>{p.name}</b><small>{[p.course, p.location].filter(Boolean).join(" · ") || "Student"}</small></div>
        <span className={`presence ${p.availability === "available" ? "online" : ""}`}>{p.availability === "available" ? "Available" : "Busy"}</span>
      </div>
      {(p.college || p.cgpa != null || p.semester != null) && <p className="dc-desc">{[p.college, p.cgpa != null ? `CGPA ${p.cgpa}` : null, p.semester != null ? `Semester ${p.semester}` : null].filter(Boolean).join(" · ")}</p>}
      {p.leetcode_id && <p className="dc-desc">LeetCode: {p.leetcode_id}</p>}
      {p.bio && <p className="dc-desc dc-gap">{p.bio}</p>}
      <TagList items={skills} />
      {p.interests?.length > 0 && <p className="dc-desc">Interests: {p.interests.join(", ")}</p>}
      <p className="dc-desc">Experience: {p.experience_level || "n/a"}</p>
      {p.github_url && <p className="dc-desc"><a href={p.github_url} target="_blank" rel="noreferrer">GitHub</a></p>}
      {loading && <p className="dc-note">Loading full profile...</p>}
      {error && <p className="dc-note">The full profile could not be loaded; showing the summary.</p>}
      <button className="primary-button modal-submit dc-full" onClick={onInvite}>Invite to my team</button>
    </Modal>
  );
}
