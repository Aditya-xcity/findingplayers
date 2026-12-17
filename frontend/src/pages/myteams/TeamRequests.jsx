// Requests sub-tab of one team (owner / admin only): pending applications and sent invitations.
import React from "react";
import { api } from "../../api/client.js";
import { SectionTitle, StateBox, useLoad } from "../../components/common.jsx";
import { ReviewApplicationRow, SentInvitationRow } from "./RequestRows.jsx";

export default function TeamRequests({ team, onChanged }) {
  const apps = useLoad(() => api.get(`/teams/${team.id}/applications`, { status: "pending" }), [team.id]);
  const invites = useLoad(() => api.get(`/teams/${team.id}/invitations`), [team.id]);
  const changed = () => { apps.reload(); invites.reload(); onChanged(); };

  return (
    <div className="requests-content">
      <SectionTitle title="Applications to review" />
      <StateBox loading={apps.loading} error={apps.error} onRetry={apps.reload}
        empty={apps.data && apps.data.length === 0} emptyText="No pending applications.">
        {apps.data && apps.data.map(a => <ReviewApplicationRow key={a.id} item={a} onChanged={changed} />)}
      </StateBox>

      <div className="mt-section-gap"><SectionTitle title="Invitations you sent" /></div>
      <StateBox loading={invites.loading} error={invites.error} onRetry={invites.reload}
        empty={invites.data && invites.data.length === 0} emptyText="No invitations sent. Invite people from Discover.">
        {invites.data && invites.data.map(i => <SentInvitationRow key={i.id} item={i} onChanged={changed} />)}
      </StateBox>
    </div>
  );
}
