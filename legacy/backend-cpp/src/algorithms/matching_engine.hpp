#pragma once

#include <string>
#include <vector>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <unordered_set>

namespace teamforge {

struct CandidateProfile {
    std::uint64_t user_id = 0;
    std::string name;
    std::string email;
    int exp_yrs = 0;
    std::string dsa_experience = "none";
    std::vector<std::string> skills;
};

struct ProjectRequirements {
    std::uint64_t project_id = 0;
    std::string title;
    std::string domain;
    int min_exp_yrs = 0;
    std::string min_dsa = "beginner";
    std::vector<std::string> required_skills;
};

struct MatchResult {
    int compatibility_score = 0;
    int aged_priority_score = 0;
    double hours_pending = 0.0;
    double hours_remaining = 72.0;
    bool is_expired = false;
    double skill_score = 0.0;
    double exp_score = 0.0;
    double dsa_score = 0.0;
    std::vector<std::string> matching_skills;
};

class MatchingEngine {
public:
    static constexpr double DEFAULT_LEASE_HOURS = 72.0;
    static constexpr double AGING_RATE_PER_HOUR = 0.45;

    static std::string to_lower(const std::string& s) {
        std::string res = s;
        std::transform(res.begin(), res.end(), res.begin(), [](unsigned char c) {
            return static_cast<char>(std::tolower(c));
        });
        return res;
    }

    static int dsa_to_rank(const std::string& dsa) {
        std::string lower = to_lower(dsa);
        if (lower == "advanced") return 3;
        if (lower == "intermediate") return 2;
        if (lower == "beginner") return 1;
        return 0;
    }

    static double calculate_skill_overlap(
        const std::vector<std::string>& candidate_skills,
        const std::vector<std::string>& required_skills,
        std::vector<std::string>& matched_out) 
    {
        matched_out.clear();
        if (required_skills.empty()) {
            return 85.0;
        }

        std::unordered_set<std::string> cand_set;
        for (const auto& s : candidate_skills) {
            cand_set.insert(to_lower(s));
        }

        int matches = 0;
        for (const auto& req : required_skills) {
            std::string low_req = to_lower(req);
            bool found = false;
            if (cand_set.find(low_req) != cand_set.end()) {
                found = true;
            } else {
                for (const auto& cs : cand_set) {
                    if (cs.find(low_req) != std::string::npos || low_req.find(cs) != std::string::npos) {
                        found = true;
                        break;
                    }
                }
            }

            if (found) {
                matches++;
                matched_out.push_back(req);
            }
        }

        return (static_cast<double>(matches) / static_cast<double>(required_skills.size())) * 100.0;
    }

    static double calculate_exp_score(int candidate_exp, int required_exp) {
        if (candidate_exp >= required_exp) {
            return 100.0;
        }
        int diff = required_exp - candidate_exp;
        double score = 100.0 - (diff * 25.0);
        return (score < 20.0) ? 20.0 : score;
    }

    static double calculate_dsa_score(const std::string& candidate_dsa, const std::string& required_dsa) {
        int cand_rank = dsa_to_rank(candidate_dsa);
        int req_rank = dsa_to_rank(required_dsa);

        if (cand_rank >= req_rank) {
            return 100.0;
        }
        int diff = req_rank - cand_rank;
        double score = 100.0 - (diff * 30.0);
        return (score < 20.0) ? 20.0 : score;
    }

    static MatchResult evaluate_match(
        const CandidateProfile& candidate,
        const ProjectRequirements& project,
        double hours_pending = 0.0,
        double lease_hours = DEFAULT_LEASE_HOURS)
    {
        MatchResult res;
        res.hours_pending = hours_pending;
        res.hours_remaining = std::max(0.0, lease_hours - hours_pending);
        res.is_expired = (hours_pending >= lease_hours);

        res.skill_score = calculate_skill_overlap(candidate.skills, project.required_skills, res.matching_skills);
        res.exp_score = calculate_exp_score(candidate.exp_yrs, project.min_exp_yrs);
        res.dsa_score = calculate_dsa_score(candidate.dsa_experience, project.min_dsa);

        double composite = (0.50 * res.skill_score) + (0.30 * res.exp_score) + (0.20 * res.dsa_score);
        res.compatibility_score = std::clamp(static_cast<int>(std::round(composite)), 15, 100);

        double aged = static_cast<double>(res.compatibility_score) + (hours_pending * AGING_RATE_PER_HOUR);
        res.aged_priority_score = std::clamp(static_cast<int>(std::round(aged)), res.compatibility_score, 100);

        return res;
    }
};

}
