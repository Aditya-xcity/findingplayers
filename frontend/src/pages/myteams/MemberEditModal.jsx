// Change a member's title and (owner only) role.
import React, { useState } from "react";
import { Check } from "lucide-react";
import { api } from "../../api/client.js";
import { Modal } from "../../components/common.jsx";
import useAction from "./useAction.js";

export default function MemberEditModal({ teamId, member, canChangeRole, onClose, onSaved }) {
  const { run, busy } = useAction();
  const [role, setRole] = useState(member.role);
  const [title, setTitle] = useState(member.title || "");

  const submit = async e => {
    e.preventDefault();
    const body = { title };
    if (canChangeRole && member.role !== "owner") body.role = role;
    const ok = await run(() => api.patch(`/teams/${teamId}/members/${member.id}`, body), "Member updated");
    if (ok) { onSaved(); onClose(); }
  };

  return (
    <Modal title={`Edit ${member.name}`} onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <label>Title <small>Shown next to their name, e.g. Frontend lead</small>
          <input maxLength={80} value={title} onChange={e => setTitle(e.target.value)} />
        </label>
        {canChangeRole && member.role !== "owner" && (
          <label>Permission level
            <select value={role} onChange={e => setRole(e.target.value)}>
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
          </label>
        )}
        <button className="primary-button modal-submit" disabled={busy}><Check size={15} /> Save</button>
      </form>
    </Modal>
  );
}
