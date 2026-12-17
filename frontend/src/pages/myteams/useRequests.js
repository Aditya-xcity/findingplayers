// Loads everything on the Requests tab: my sent applications, invitations I received, and
// (for teams I own/admin) pending applications + sent invitations.
import { api } from "../../api/client.js";
import { useLoad } from "../../components/common.jsx";

export default function useRequests(teams) {
  const managed = (teams || []).filter(t => ["owner", "admin"].includes(t.viewer.role));
  const key = managed.map(t => t.id).join(",");

  const state = useLoad(async () => {
    const [myApps, invites, perTeam] = await Promise.all([
      api.get("/applications/mine"),
      api.get("/invitations/mine"),
      Promise.all(managed.map(async team => {
        const [applications, invitations] = await Promise.all([
          api.get(`/teams/${team.id}/applications`, { status: "pending" }),
          api.get(`/teams/${team.id}/invitations`),
        ]);
        return { team, applications, invitations };
      })),
    ]);
    return { myApps, invites, managed: perTeam };
  }, [key]);

  // things that wait for MY action: invitations to answer + applications to review
  const d = state.data;
  const pendingCount = d
    ? d.invites.filter(i => i.status === "pending").length + d.managed.reduce((n, m) => n + m.applications.length, 0)
    : 0;
  return { ...state, pendingCount };
}
