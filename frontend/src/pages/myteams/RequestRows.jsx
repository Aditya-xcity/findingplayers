// Rows used on the Requests tab and the team's Requests sub-tab. Each row does its own API call,
// shows a toast, then calls onChanged() so the lists refresh.
import React from "react";
import { api } from "../../api/client.js";
import useAction from "./useAction.js";

function StatusPill({ status }) {
  return <span className={`request-status ${status}`}>{status}</span>;
}

function Row({ initials, title, subtitle, note, status, children }) {
  return (
    <div className="request-row">
      <div className="team-avatar">{initials}</div>
      <div className="request-copy"><b>{title}</b><small>{subtitle}</small>{note && <small className="mt-note">"{note}"</small>}</div>
      <StatusPill status={status} />
      {children}
    </div>
  );
}

/** An application I sent (Withdraw while pending). */
export function MyApplicationRow({ item, onChanged }) {
  const { run, busy } = useAction();
  const withdraw = async () => {
    if (await run(() => api.post(`/applications/${item.id}/withdraw`), "Application withdrawn")) onChanged();
  };
  return (
    <Row initials={item.team.initials} title={item.team.name}
      subtitle={item.requirement_title ? `Applied for ${item.requirement_title}` : "Join team application"} status={item.status}>
      {item.status === "pending" && <button className="small-outline" onClick={withdraw} disabled={busy}>Withdraw</button>}
    </Row>
  );
}

/** An invitation I received (Accept / Decline while pending). */
export function ReceivedInvitationRow({ item, onChanged }) {
  const { run, busy } = useAction();
  const act = async (action, message) => {
    if (await run(() => api.post(`/invitations/${item.id}/${action}`), message)) onChanged();
  };
  return (
    <Row initials={item.team.initials} title={item.team.name} subtitle={`Invited by ${item.invited_by.name}`}
      note={item.message} status={item.status}>
      {item.status === "pending" && (
        <>
          <button className="primary-button mt-small" onClick={() => act("accept", `You joined ${item.team.name}`)} disabled={busy}>Accept</button>
          <button className="small-outline" onClick={() => act("decline", "Invitation declined")} disabled={busy}>Decline</button>
        </>
      )}
    </Row>
  );
}

/** An application to a team I manage (Accept / Reject while pending). */
export function ReviewApplicationRow({ item, onChanged }) {
  const { run, busy } = useAction();
  const act = async (action, message) => {
    if (await run(() => api.post(`/applications/${item.id}/${action}`), message)) onChanged();
  };
  const skills = item.applicant.skills.slice(0, 4).join(", ");
  return (
    <Row initials={item.applicant.initials} title={item.applicant.name}
      subtitle={[item.applicant.course, skills, item.requirement_title && `for ${item.requirement_title}`].filter(Boolean).join(" · ") || "No details added"}
      note={item.message} status={item.status}>
      {item.status === "pending" && (
        <>
          <button className="primary-button mt-small" onClick={() => act("accept", `${item.applicant.name} joined the team`)} disabled={busy}>Accept</button>
          <button className="small-outline" onClick={() => act("reject", "Application rejected")} disabled={busy}>Reject</button>
        </>
      )}
    </Row>
  );
}

/** An invitation my team sent (Revoke while pending). */
export function SentInvitationRow({ item, onChanged }) {
  const { run, busy } = useAction();
  const revoke = async () => {
    if (await run(() => api.post(`/invitations/${item.id}/revoke`), "Invitation revoked")) onChanged();
  };
  return (
    <Row initials={item.invited_user.initials} title={item.invited_user.name} subtitle={`Invited by ${item.invited_by.name}`}
      note={item.message} status={item.status}>
      {item.status === "pending" && <button className="small-outline" onClick={revoke} disabled={busy}>Revoke</button>}
    </Row>
  );
}
