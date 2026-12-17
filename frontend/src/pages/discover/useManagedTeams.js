// Teams where I am owner or admin (needed to invite people or post urgent requests).
import { api } from "../../api/client.js";
import { useLoad } from "../../components/common.jsx";

export default function useManagedTeams() {
  const state = useLoad(() => api.get("/teams/mine", { scope: "all" }), []);
  const teams = (state.data || []).filter(t => !t.viewer?.role || ["owner", "admin"].includes(t.viewer.role));
  return { ...state, teams };
}
