// Members sub-tab. Controls are shown only when the permission matrix allows them.
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { UserPlus } from "lucide-react";
import { api } from "../../api/client.js";
import { Avatar } from "../../components/common.jsx";
import { useAuth } from "../../context/AuthContext.jsx";
import ConfirmModal from "./ConfirmModal.jsx";
import MemberEditModal from "./MemberEditModal.jsx";
import useAction from "./useAction.js";

export default function Members({ team, reload }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { run } = useAction();
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);

  const myRole = team.my_role;
  const canEdit = m => myRole === "owner" || (myRole === "admin" && m.role === "member");
  const canRemove = m => m.id !== user?.id && (myRole === "owner" ? m.role !== "owner" : myRole === "admin" && m.role === "member");

  const remove = async () => {
    const ok = await run(() => api.del(`/teams/${team.id}/members/${removing.id}`), `${removing.name} removed`);
    if (ok) reload();
    return ok;
  };

  return (
    <div className="members-content">
      <div className="sub-panel-head">
        <h3>Team members ({team.members.length})</h3>
        {team.permissions.can_manage_members && (
          <button className="small-outline" onClick={() => navigate("/discover?mode=members")}><UserPlus size={13} /> Invite</button>
        )}
      </div>
      {team.members.map(m => (
        <div className="person-row" key={m.id}>
          <Avatar initials={m.initials} />
          <div>
            <b>{m.name}{m.id === user?.id && " (you)"}</b>
            <small>{m.title || (m.role === "owner" ? "Team lead" : "Member")}{m.availability ? ` · ${m.availability}` : ""}</small>
          </div>
          <span className="role-pill mt-capitalize">{m.role}</span>
          {canEdit(m) && <button className="small-outline" onClick={() => setEditing(m)}>Edit</button>}
          {canRemove(m) && <button className="small-outline mt-danger-outline" onClick={() => setRemoving(m)}>Remove</button>}
        </div>
      ))}
      <p className="muted-small mt-footnote">{team.open_slots} open spots remaining</p>

      {editing && (
        <MemberEditModal teamId={team.id} member={editing} canChangeRole={myRole === "owner"}
          onClose={() => setEditing(null)} onSaved={reload} />
      )}
      {removing && (
        <ConfirmModal title="Remove member" confirmLabel="Remove" onClose={() => setRemoving(null)} onConfirm={remove}
          message={`Remove ${removing.name} from ${team.name}? They will be notified.`} />
      )}
    </div>
  );
}
