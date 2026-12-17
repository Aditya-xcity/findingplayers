// "Are you sure?" dialog. onConfirm is async and returns true when it worked (then the dialog closes).
import React, { useState } from "react";
import { Modal } from "../../components/common.jsx";

export default function ConfirmModal({ title, message, confirmLabel = "Confirm", onConfirm, onClose }) {
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    const worked = await onConfirm();
    setBusy(false);
    if (worked) onClose();
  };
  return (
    <Modal title={title} onClose={onClose}>
      <p className="mt-confirm-text">{message}</p>
      <div className="mt-modal-actions">
        <button className="secondary-button" onClick={onClose}>Cancel</button>
        <button className="primary-button mt-danger" onClick={confirm} disabled={busy}>{confirmLabel}</button>
      </div>
    </Modal>
  );
}
