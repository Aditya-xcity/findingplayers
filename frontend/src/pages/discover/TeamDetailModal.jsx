// Team detail popup. Basic info comes from the card; members/roles come from GET /teams/<id>.
import React from "react";
import { api } from "../../api/client.js";
import { Modal, StateBox, TagList, useLoad } from "../../components/common.jsx";
import { joinState } from "./format.js";

export default function TeamDetailModal({ team, status, onClose, onRequest }) {
  const { data, loading, error, reload } = useLoad(() => api.get(`/teams/${team.id}`), [team.id]);
  const join = joinState(team, status);
  const requirements = (data?.requirements || []).filter(r => r.is_open);

  return (
    <Modal title={team.name} onClose={onClose}>
      <p className="dc-desc">{team.event_name ? `${team.event_name} · ` : ""}{team.event_type} · {team.member_count} of {team.capacity} members</p>
      <p>{team.description}</p>
      <TagList items={team.skills} />

      <StateBox loading={loading} error={error ? { message: "Could not load the full team details right now." } : null} onRetry={reload}>
        {data && <>
          <b className="filter-label">Open roles</b>
          {requirements.length === 0 && <p className="dc-desc">No open roles listed.</p>}
          {requirements.map(r => (
            <div className="dc-row" key={r.id}>
              <div><b>{r.role_title}</b><small>{r.slots} spot(s){r.skills?.length ? ` · ${r.skills.join(", ")}` : ""}{r.minimum_cgpa != null ? ` · CGPA ≥ ${r.minimum_cgpa}` : ""}</small></div>
              <button className="small-outline" disabled={join.disabled} onClick={() => onRequest(r.id)}>Apply for role</button>
            </div>
          ))}
          <b className="filter-label dc-gap">Members</b>
          {(data.members || []).map(m => (
            <div className="dc-row" key={m.id}><b>{m.name}</b><small>{m.title || m.role}</small></div>
          ))}
        </>}
      </StateBox>

      <button className="primary-button modal-submit dc-full" disabled={join.disabled} onClick={() => onRequest()}>{join.label}</button>
    </Modal>
  );
}
