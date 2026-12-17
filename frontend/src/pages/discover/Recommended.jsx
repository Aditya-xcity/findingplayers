// "Recommended for you" strip (teams on the Teams tab, people on the Members tab). Hidden when empty or failing.
import React from "react";
import { api } from "../../api/client.js";
import { SectionTitle, useLoad } from "../../components/common.jsx";
import MemberCard from "./MemberCard.jsx";
import TeamCard from "./TeamCard.jsx";

export default function Recommended({ mode, statuses, onJoin, onOpenTeam, onInvite, onOpenPerson }) {
  const { data } = useLoad(() => api.get("/discover/recommendations", { limit: 4 }), []);
  const items = (mode === "members" ? data?.members : data?.teams) || [];
  if (items.length === 0) return null;

  return (
    <div className="dc-strip">
      <SectionTitle title="Recommended for you" />
      <div className="dc-results-grid">
        {mode === "members"
          ? items.slice(0, 2).map(p => <MemberCard key={p.id} person={p} onInvite={() => onInvite(p)} onOpen={() => onOpenPerson(p)} />)
          : items.slice(0, 2).map(t => (
            <TeamCard key={t.id} team={t} status={statuses[t.id]} onRequest={() => onJoin(t)} onOpen={() => onOpenTeam(t)} />
          ))}
      </div>
    </div>
  );
}
