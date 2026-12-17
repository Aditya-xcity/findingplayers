// Right column: one team with Overview / Members / Recruitment / Requests sub-tabs and the Manage menu.
import React, { useState } from "react";
import { api } from "../../api/client.js";
import { StateBox, useLoad } from "../../components/common.jsx";
import ConfirmModal from "./ConfirmModal.jsx";
import Members from "./Members.jsx";
import Overview from "./Overview.jsx";
import Recruitment from "./Recruitment.jsx";
import TeamFormModal from "./TeamFormModal.jsx";
import TeamRequests from "./TeamRequests.jsx";
import TransferModal from "./TransferModal.jsx";
import useAction from "./useAction.js";

export default function TeamPanel({ teamId, onChanged, onGone }) {
  const { data: team, loading, error, reload } = useLoad(() => api.get(`/teams/${teamId}`), [teamId]);
  const { run } = useAction();
  const [subtab, setSubtab] = useState("Overview");
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState(""); // edit | transfer | delete | leave

  const refresh = () => { reload(); onChanged(); };
  const closeDialog = () => setDialog("");

  const leave = async () => {
    const ok = await run(() => api.post(`/teams/${teamId}/leave`), "You left the team");
    if (ok) onGone();
    return ok;
  };
  const remove = async () => {
    const ok = await run(() => api.del(`/teams/${teamId}`), "Team deleted");
    if (ok) onGone();
    return ok;
  };

  const tabs = ["Overview", "Members", "Recruitment"];
  if (team && team.permissions.can_manage_members) tabs.push("Requests");
  const pick = item => { setMenuOpen(false); setDialog(item); };

  return (
    <section className="panel team-workspace">
      <StateBox loading={loading && !team} error={error} onRetry={reload}>
        {team && (
          <>
            <div className="workspace-heading">
              <div><h2>{team.name}</h2><p>{team.member_count} members · {team.event_type} team</p></div>
              <div className="mt-menu-wrap">
                <button className="secondary-button" onClick={() => setMenuOpen(o => !o)} aria-haspopup="menu" aria-expanded={menuOpen}>Manage team</button>
                {menuOpen && (
                  <>
                    <div className="mt-menu-backdrop" onClick={() => setMenuOpen(false)} />
                    <div className="mt-menu" role="menu">
                      {team.permissions.can_edit && <button role="menuitem" onClick={() => pick("edit")}>Edit team</button>}
                      {team.my_role === "owner" && <button role="menuitem" onClick={() => pick("transfer")}>Transfer ownership</button>}
                      {team.my_role !== "owner" && <button role="menuitem" onClick={() => pick("leave")}>Leave team</button>}
                      {team.permissions.can_delete && <button role="menuitem" className="mt-menu-danger" onClick={() => pick("delete")}>Delete team</button>}
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="segmented workspace-tabs">
              {tabs.map(x => <button key={x} className={subtab === x ? "selected" : ""} onClick={() => setSubtab(x)}>{x}</button>)}
            </div>

            {subtab === "Overview" && <Overview team={team} />}
            {subtab === "Members" && <Members team={team} reload={refresh} />}
            {subtab === "Recruitment" && <Recruitment team={team} reload={refresh} />}
            {subtab === "Requests" && <TeamRequests team={team} onChanged={refresh} />}

            {dialog === "edit" && <TeamFormModal team={team} onClose={closeDialog} onSaved={refresh} />}
            {dialog === "transfer" && <TransferModal team={team} onClose={closeDialog} onDone={refresh} />}
            {dialog === "leave" && (
              <ConfirmModal title="Leave team" confirmLabel="Leave team" onClose={closeDialog} onConfirm={leave}
                message={`Leave ${team.name}? You will lose access to its workspace.`} />
            )}
            {dialog === "delete" && (
              <ConfirmModal title="Delete team" confirmLabel="Delete team" onClose={closeDialog} onConfirm={remove}
                message={`Delete ${team.name}? Members, tasks, polls and history are removed for everyone. This cannot be undone.`} />
            )}
          </>
        )}
      </StateBox>
    </section>
  );
}
