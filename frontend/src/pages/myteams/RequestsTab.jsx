// Top-level "Requests" tab: what I sent, what I received, and what I have to review for teams I manage.
import React from "react";
import { SectionTitle, StateBox } from "../../components/common.jsx";
import { MyApplicationRow, ReceivedInvitationRow, ReviewApplicationRow, SentInvitationRow } from "./RequestRows.jsx";

export default function RequestsTab({ requests, onChanged }) {
  const { data, loading, error, reload } = requests;
  const changed = () => { reload(); onChanged(); };

  return (
    <div className="mt-requests">
      <StateBox loading={loading} error={error} onRetry={reload}>
        {data && (
          <>
            <section className="panel requests-panel">
              <SectionTitle title="Invitations for you" />
              {data.invites.length === 0 && <div className="empty-state">No invitations yet.</div>}
              {data.invites.map(i => <ReceivedInvitationRow key={i.id} item={i} onChanged={changed} />)}
            </section>

            <section className="panel requests-panel">
              <SectionTitle title="Your applications" />
              {data.myApps.length === 0 && <div className="empty-state">You haven't sent any requests yet. Discover a team to get started.</div>}
              {data.myApps.map(a => <MyApplicationRow key={a.id} item={a} onChanged={changed} />)}
            </section>

            {data.managed.map(({ team, applications, invitations }) => (
              <section className="panel requests-panel" key={team.id}>
                <SectionTitle title={`${team.name}: applications to review`} />
                {applications.length === 0 && <div className="empty-state">No pending applications.</div>}
                {applications.map(a => <ReviewApplicationRow key={a.id} item={a} onChanged={changed} />)}
                {invitations.length > 0 && (
                  <>
                    <div className="mt-section-gap"><SectionTitle title="Invitations sent" /></div>
                    {invitations.map(i => <SentInvitationRow key={i.id} item={i} onChanged={changed} />)}
                  </>
                )}
              </section>
            ))}
          </>
        )}
      </StateBox>
    </div>
  );
}
