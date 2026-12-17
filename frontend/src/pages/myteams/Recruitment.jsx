// Recruitment sub-tab: the "recruiting" switch and the list of roles the team is looking for.
import React, { useState } from "react";
import { Plus } from "lucide-react";
import { api } from "../../api/client.js";
import { TagList } from "../../components/common.jsx";
import ConfirmModal from "./ConfirmModal.jsx";
import RequirementModal from "./RequirementModal.jsx";
import useAction from "./useAction.js";

export default function Recruitment({ team, reload }) {
  const { run, busy } = useAction();
  const [editing, setEditing] = useState(undefined); // undefined = closed, null = adding, object = editing
  const [deleting, setDeleting] = useState(null);
  const canEdit = team.permissions.can_edit;

  const toggleRecruiting = async () => {
    const next = !team.is_recruiting;
    const ok = await run(() => api.put(`/teams/${team.id}`, { is_recruiting: next }),
      next ? "Team is open for applications" : "Recruiting paused");
    if (ok) reload();
  };
  const remove = async () => {
    const ok = await run(() => api.del(`/teams/${team.id}/requirements/${deleting.id}`), "Requirement deleted");
    if (ok) reload();
    return ok;
  };

  return (
    <div className="recruitment-content">
      <div className="mt-recruit-banner">
        <div>
          <b>{team.is_recruiting ? "Recruiting is on" : "Recruiting is off"}</b>
          <small>{team.is_recruiting ? "People can find this team in Discover and apply." : "The team is hidden from new applications."}</small>
        </div>
        {canEdit && <button className="small-outline" onClick={toggleRecruiting} disabled={busy}>{team.is_recruiting ? "Pause recruiting" : "Start recruiting"}</button>}
      </div>

      <div className="sub-panel-head">
        <h3>Roles we need ({team.requirements.length})</h3>
        {canEdit && <button className="small-outline" onClick={() => setEditing(null)}><Plus size={13} /> Add requirement</button>}
      </div>

      {team.requirements.length === 0 && <div className="empty-state">No roles listed yet.{canEdit && " Add a requirement so people know who you need."}</div>}
      {team.requirements.map(r => (
        <div className="person-row" key={r.id}>
          <div className="mt-grow">
            <b>{r.role_title}</b>
            <small>{r.slots} position{r.slots === 1 ? "" : "s"}{r.minimum_cgpa != null && ` · Min. CGPA ${r.minimum_cgpa}/10`}</small>
            {r.skills.length > 0 && <TagList items={r.skills} />}
          </div>
          <span className={`role-pill ${r.is_open ? "" : "mt-pill-closed"}`}>{r.is_open ? "Open" : "Closed"}</span>
          {canEdit && <button className="small-outline" onClick={() => setEditing(r)}>Edit</button>}
          {canEdit && <button className="small-outline mt-danger-outline" onClick={() => setDeleting(r)}>Delete</button>}
        </div>
      ))}

      {editing !== undefined && (
        <RequirementModal teamId={team.id} requirement={editing} onClose={() => setEditing(undefined)} onSaved={reload} />
      )}
      {deleting && (
        <ConfirmModal title="Delete requirement" confirmLabel="Delete" onClose={() => setDeleting(null)} onConfirm={remove}
          message={`Delete the "${deleting.role_title}" requirement?`} />
      )}
    </div>
  );
}
