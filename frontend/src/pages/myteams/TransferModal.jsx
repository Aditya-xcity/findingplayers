// Owner picks another member to become the new owner (the old owner becomes an admin).
import React, { useState } from "react";
import { api } from "../../api/client.js";
import { Modal } from "../../components/common.jsx";
import { useAuth } from "../../context/AuthContext.jsx";
import useAction from "./useAction.js";

export default function TransferModal({ team, onClose, onDone }) {
  const { user } = useAuth();
  const { run, busy } = useAction();
  const others = team.members.filter(m => m.id !== user?.id);
  const [target, setTarget] = useState(others[0]?.id || "");

  const submit = async e => {
    e.preventDefault();
    const ok = await run(() => api.post(`/teams/${team.id}/transfer`, { user_id: others.find(m => String(m.id) === String(target))?.id || target }), "Ownership transferred");
    if (ok) { onDone(); onClose(); }
  };

  return (
    <Modal title="Transfer ownership" onClose={onClose}>
      {others.length === 0 ? <div className="empty-state">Add another member first.</div> : (
        <form className="modal-form" onSubmit={submit}>
          <p className="mt-confirm-text">The new owner gets full control. You will become an admin.</p>
          <label>New owner
            <select value={target} onChange={e => setTarget(e.target.value)}>
              {others.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <button className="primary-button modal-submit" disabled={busy}>Transfer ownership</button>
        </form>
      )}
    </Modal>
  );
}
