#pragma once

#include <string>
#include <vector>
#include <unordered_map>
#include <unordered_set>
#include <algorithm>
#include "crow.h"

namespace os {

struct GraphEdge {
    std::string from;
    std::string to;
};

struct DeadlockAnalysisResult {
    bool has_deadlock = false;
    std::vector<std::string> cycle_nodes;
    std::string explanation;
    std::string victim_aborted;
    std::vector<std::string> graph_nodes;
    std::vector<GraphEdge> graph_edges;

    crow::json::wvalue to_json() const {
        crow::json::wvalue res;
        res["has_deadlock"] = has_deadlock;
        res["explanation"] = explanation;
        res["victim_aborted"] = victim_aborted;

        crow::json::wvalue::list cycle_list;
        for (const auto& node : cycle_nodes) {
            cycle_list.push_back(node);
        }
        res["cycle_nodes"] = std::move(cycle_list);

        crow::json::wvalue g;
        crow::json::wvalue::list nodes_list;
        for (const auto& n : graph_nodes) {
            nodes_list.push_back(n);
        }
        g["nodes"] = std::move(nodes_list);

        crow::json::wvalue::list edges_list;
        for (const auto& edge : graph_edges) {
            crow::json::wvalue e;
            e["from"] = edge.from;
            e["to"] = edge.to;
            edges_list.push_back(std::move(e));
        }
        g["edges"] = std::move(edges_list);
        res["graph"] = std::move(g);

        return res;
    }
};

class WaitForGraph {
private:
    std::unordered_map<std::string, std::vector<std::string>> adj;
    std::unordered_set<std::string> nodes;

    bool dfs(const std::string& u,
             std::unordered_map<std::string, int>& color,
             std::vector<std::string>& path,
             std::vector<std::string>& cycle) {
        color[u] = 1;
        path.push_back(u);

        if (adj.find(u) != adj.end()) {
            for (const auto& v : adj[u]) {
                if (color[v] == 1) {
                    auto it = std::find(path.begin(), path.end(), v);
                    if (it != path.end()) {
                        cycle.assign(it, path.end());
                        cycle.push_back(v);
                    }
                    return true;
                }
                if (color[v] == 0) {
                    if (dfs(v, color, path, cycle)) {
                        return true;
                    }
                }
            }
        }

        color[u] = 2;
        path.pop_back();
        return false;
    }

public:
    void add_node(const std::string& u) {
        nodes.insert(u);
    }

    void add_wait_edge(const std::string& from, const std::string& to) {
        nodes.insert(from);
        nodes.insert(to);
        adj[from].push_back(to);
    }

    void remove_node(const std::string& u) {
        nodes.erase(u);
        adj.erase(u);
        for (auto& pair : adj) {
            auto& neighbors = pair.second;
            neighbors.erase(std::remove(neighbors.begin(), neighbors.end(), u), neighbors.end());
        }
    }

    DeadlockAnalysisResult detect_and_resolve() {
        DeadlockAnalysisResult result;
        for (const auto& n : nodes) {
            result.graph_nodes.push_back(n);
        }
        for (const auto& pair : adj) {
            for (const auto& to : pair.second) {
                result.graph_edges.push_back({pair.first, to});
            }
        }

        std::unordered_map<std::string, int> color;
        for (const auto& n : nodes) {
            color[n] = 0;
        }

        std::vector<std::string> path;
        std::vector<std::string> cycle;
        bool found = false;

        for (const auto& n : nodes) {
            if (color[n] == 0) {
                if (dfs(n, color, path, cycle)) {
                    found = true;
                    break;
                }
            }
        }

        if (found) {
            result.has_deadlock = true;
            result.cycle_nodes = cycle;
            result.victim_aborted = cycle.size() > 1 ? cycle[cycle.size() - 2] : cycle[0];
            result.explanation = "Circular wait detected in Wait-For Graph: " + format_cycle(cycle) +
                                 ". Resolving deadlock by preempting victim [" + result.victim_aborted + "] and rolling back its allocation.";
        } else {
            result.has_deadlock = false;
            result.explanation = "No circular wait detected. The system state is safe and free of deadlocks.";
            result.victim_aborted = "None";
        }

        return result;
    }

    static std::string format_cycle(const std::vector<std::string>& c) {
        std::string s;
        for (size_t i = 0; i < c.size(); i++) {
            s += c[i];
            if (i + 1 < c.size()) s += " -> ";
        }
        return s;
    }
};

}
