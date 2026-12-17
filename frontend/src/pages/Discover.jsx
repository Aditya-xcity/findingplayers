// Discover tab: search teams, people and urgent openings. Small pieces live in pages/discover/.
import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, Search, X, Zap } from "lucide-react";

import { api } from "../api/client.js";
import { StateBox, useLoad } from "../components/common.jsx";
import FilterPanel, { EMPTY_FILTERS } from "./discover/FilterPanel.jsx";
import InviteModal from "./discover/InviteModal.jsx";
import JoinModal from "./discover/JoinModal.jsx";
import MemberCard from "./discover/MemberCard.jsx";
import MyUrgentRequests from "./discover/MyUrgentRequests.jsx";
import ProfileModal from "./discover/ProfileModal.jsx";
import Recommended from "./discover/Recommended.jsx";
import TeamCard from "./discover/TeamCard.jsx";
import TeamDetailModal from "./discover/TeamDetailModal.jsx";
import UrgentCard from "./discover/UrgentCard.jsx";
import UrgentPostModal from "./discover/UrgentPostModal.jsx";
import "./Discover.css";

const MODES = ["teams", "members", "urgent"];
const MODE_LABEL = { teams: "Teams", members: "Members", urgent: "Urgent" };
const SORTS = { teams: [["match", "Best match"], ["new", "Newest"]], members: [["match", "Best match"], ["name", "Name"]] };

const PAGE_SIZE = 24;

/** Request one extra card to tell whether another page exists. */
function fetchResults(mode, q, f, sort, page) {
  const skills = f.skills.join(",");
  const pagination = { limit: PAGE_SIZE + 1, offset: page * PAGE_SIZE };
  if (mode === "teams") return api.get("/discover/teams", { q, skills, event_type: f.event_type, availability: f.availability, role: f.role, sort, ...pagination });
  if (mode === "members") return api.get("/discover/members", { q, skills, experience: f.experience, available: f.available ? 1 : "", min_cgpa: f.min_cgpa, college: f.college, semester: f.semester, proficiency: f.proficiency, sort, ...pagination });
  return api.get("/discover/emergency", { q, skills, ...pagination });
}

export default function Discover() {
  const [params, setParams] = useSearchParams();
  const mode = MODES.includes(params.get("mode")) ? params.get("mode") : "teams";
  const urlQ = params.get("q") || "";

  const [text, setText] = useState(urlQ);       // what is typed in the box
  const [query, setQuery] = useState(urlQ);     // what is actually searched (debounced)
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [sort, setSort] = useState("match");
  const [statuses, setStatuses] = useState({}); // team id -> "pending" after I apply (updates cards at once)
  const [dialog, setDialog] = useState(null);   // {type: "join|team|invite|person|post", ...}
  const [mineKey, setMineKey] = useState(0);
  const [cursor, setCursor] = useState({ key: "", page: 0 });
  const resultKey = JSON.stringify([mode, query, filters, sort]);
  const page = cursor.key === resultKey ? cursor.page : 0;
  const goTo = next => setCursor({ key: resultKey, page: next });

  // the header search (or a link) changed ?q=
  useEffect(() => { setText(urlQ); setQuery(urlQ); }, [urlQ]);
  // debounce typing
  useEffect(() => {
    const id = setTimeout(() => setQuery(text.trim()), 400);
    return () => clearTimeout(id);
  }, [text]);

  const updateUrl = changes => {
    const next = new URLSearchParams(params);
    Object.entries(changes).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    setParams(next, { replace: true });
  };
  const submitSearch = () => { setQuery(text.trim()); updateUrl({ q: text.trim() }); };
  const clearSearch = () => { setText(""); setQuery(""); updateUrl({ q: "" }); };
  const switchMode = m => { setFilters(EMPTY_FILTERS); setSort("match"); updateUrl({ mode: m === "teams" ? "" : m }); };

  const { data, loading, error, reload } = useLoad(
    () => fetchResults(mode, query, filters, sort, page),
    [resultKey, page]
  );
  const results = (data || []).slice(0, PAGE_SIZE);
  const hasMore = (data || []).length > PAGE_SIZE;

  // skills for the picker: GET /skills if it exists (404 is fine), plus any skill seen in the results
  const catalog = useLoad(() => api.get("/skills").catch(() => []), []);
  const seen = results.flatMap(r => r.skills);
  const skillOptions = [...new Set([...(catalog.data || []).map(s => s.name), ...seen])].sort();

  const markPending = teamId => setStatuses(s => ({ ...s, [teamId]: "pending" }));
  const close = () => setDialog(null);
  const filtersActive = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);
  const openJoin = (team, emergencyId, requirementId) => setDialog({ type: "join", team: { id: team.id, name: team.name }, emergencyId, requirementId });

  return (
    <div className="page-content">
      <div className="page-heading"><div><h1>Discover</h1><p>Find compatible teams and members based on your skills, interests and availability.</p></div></div>

      <div className="search-bar">
        <Search size={18} />
        <input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === "Enter" && submitSearch()}
          placeholder="Search by team name, event or skill..." aria-label="Search" />
        {text && <button className="clear-search" onClick={clearSearch} aria-label="Clear search"><X size={15} /></button>}
        <button className="primary-button search-submit" onClick={submitSearch}>Search</button>
      </div>

      <div className="dc-head-actions">
        <div className="segmented tabs-discover">
          {MODES.map(m => <button key={m} className={mode === m ? "selected" : ""} onClick={() => switchMode(m)}>{MODE_LABEL[m]}</button>)}
        </div>
        {mode === "urgent" && <button className="primary-button" onClick={() => setDialog({ type: "post" })}><Zap size={13} /> Post urgent request</button>}
      </div>

      <div className="discover-layout">
        <FilterPanel key={mode} mode={mode} applied={filters} skillOptions={skillOptions}
          onApply={setFilters} onClear={() => setFilters(EMPTY_FILTERS)} />

        <div className="results-area">
          {mode === "urgent" && <MyUrgentRequests refreshKey={mineKey} onChanged={reload} />}
          {mode !== "urgent" && page === 0 && !query && !filtersActive && (
            <Recommended mode={mode} statuses={statuses} onJoin={openJoin}
              onOpenTeam={t => setDialog({ type: "team", team: t })} onInvite={p => setDialog({ type: "invite", person: p })}
              onOpenPerson={p => setDialog({ type: "person", person: p })} />
          )}

          <div className="results-heading">
            <h3>{mode === "teams" ? "Compatible teams" : mode === "members" ? "People you may want to work with" : "Urgent openings"}</h3>
            {SORTS[mode] && (
              <span>Sort: <select className="dc-sort" value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort results">
                {SORTS[mode].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select><ChevronDown size={13} /></span>
            )}
          </div>

          <div className="dc-results-grid">
            <StateBox loading={loading} error={error} onRetry={reload} empty={results.length === 0}
              emptyText={mode === "urgent" ? "No urgent openings right now. Check back soon." : mode === "members" ? "No people match. Try changing your search or filters." : "No matching teams. Try changing your search or filters."}>
              {mode === "teams" && results.map(t => (
                <TeamCard key={t.id} team={t} status={statuses[t.id]} onRequest={() => openJoin(t)} onOpen={() => setDialog({ type: "team", team: t })} />
              ))}
              {mode === "members" && results.map(p => (
                <MemberCard key={p.id} person={p} onInvite={() => setDialog({ type: "invite", person: p })} onOpen={() => setDialog({ type: "person", person: p })} />
              ))}
              {mode === "urgent" && results.map(e => (
                <UrgentCard key={e.id} item={e} status={statuses[e.team.id]} onApply={() => openJoin(e.team, e.id)} />
              ))}
            </StateBox>
          </div>
          {(page > 0 || hasMore) && (
            <div className="dc-row">
              <button className="small-outline" disabled={loading || page === 0} onClick={() => goTo(page - 1)}>Previous</button>
              <span>Page {page + 1}</span>
              <button className="small-outline" disabled={loading || !!error || !hasMore} onClick={() => goTo(page + 1)}>Next</button>
            </div>
          )}
        </div>
      </div>

      {dialog?.type === "join" && <JoinModal team={dialog.team} emergencyId={dialog.emergencyId} requirementId={dialog.requirementId} onClose={close} onApplied={markPending} />}
      {dialog?.type === "team" && (
        <TeamDetailModal team={dialog.team} status={statuses[dialog.team.id]} onClose={close} onRequest={requirementId => openJoin(dialog.team, null, requirementId)} />
      )}
      {dialog?.type === "invite" && <InviteModal person={dialog.person} onClose={close} />}
      {dialog?.type === "person" && <ProfileModal person={dialog.person} onClose={close} onInvite={() => setDialog({ type: "invite", person: dialog.person })} />}
      {dialog?.type === "post" && <UrgentPostModal onClose={close} onPosted={() => { setMineKey(k => k + 1); reload(); }} />}
    </div>
  );
}
