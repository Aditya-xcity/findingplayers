#include "crow.h"
#include <mysql.h>
#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <string>
#include <utility>
#include <vector>
#include <openssl/evp.h>
#include <openssl/rand.h>
#include <openssl/crypto.h>
#include <iomanip>
#include <sstream>
#include <stdexcept>
#include <mutex>
#include <unordered_map>
#include <chrono>
#include "algorithms/scheduler.hpp"
#include "algorithms/deadlock_detector.hpp"
#include "algorithms/matching_engine.hpp"
#ifdef DELETE
#undef DELETE
#endif
crow::response json_response(int status, crow::json::wvalue body)
{
    crow::response response(status, body.dump());
    response.set_header("Content-Type", "application/json; charset=utf-8");
    response.set_header("Access-Control-Allow-Origin", "*");
    response.set_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    response.set_header("Access-Control-Allow-Headers", "Content-Type, Authorization, Accept");
    return response;
}

static constexpr double APPLICATION_LEASE_HOURS = 72.0;

inline const char* get_env_or_default(const char* name, const char* def_val) {
    const char* val = std::getenv(name);
    return (val && std::strlen(val) > 0) ? val : def_val;
}

inline unsigned int get_env_port_or_default(const char* name, unsigned int def_val) {
    const char* val = std::getenv(name);
    return (val && std::strlen(val) > 0) ? static_cast<unsigned int>(std::atoi(val)) : def_val;
}

inline const char* get_db_host() { return get_env_or_default("TEAMFORGE_DB_HOST", "127.0.0.1"); }
inline const char* get_db_user() { return get_env_or_default("TEAMFORGE_DB_USER", "root"); }
inline const char* get_db_name() { return get_env_or_default("TEAMFORGE_DB_NAME", "teamforge_db"); }
inline unsigned int get_db_port() { return get_env_port_or_default("TEAMFORGE_DB_PORT", 3306); }
inline int get_app_port() { return get_env_port_or_default("PORT", get_env_port_or_default("TEAMFORGE_PORT", 18080)); }


std::vector<std::string> fetch_user_skills(MYSQL* conn, unsigned long long user_id) {
    std::vector<std::string> skills;
    const char* q = "SELECT s.name FROM user_skills us JOIN skills s ON us.skill_id = s.id WHERE us.user_id = ?";
    MYSQL_STMT* stmt = mysql_stmt_init(conn);
    if (!stmt) return skills;
    if (mysql_stmt_prepare(stmt, q, static_cast<unsigned long>(strlen(q))) != 0) {
        mysql_stmt_close(stmt);
        return skills;
    }
    MYSQL_BIND p[1]{};
    p[0].buffer_type = MYSQL_TYPE_LONGLONG; p[0].buffer = &user_id; p[0].is_unsigned = 1;
    mysql_stmt_bind_param(stmt, p);
    mysql_stmt_execute(stmt);
    mysql_stmt_store_result(stmt);

    char skill_name[128]{};
    unsigned long snl = 0;
    MYSQL_BIND r[1]{};
    r[0].buffer_type = MYSQL_TYPE_STRING; r[0].buffer = skill_name; r[0].buffer_length = sizeof(skill_name)-1; r[0].length = &snl;
    mysql_stmt_bind_result(stmt, r);
    while (mysql_stmt_fetch(stmt) == 0) {
        skill_name[snl] = '\0';
        skills.push_back(std::string(skill_name));
    }
    mysql_stmt_close(stmt);
    return skills;
}

std::vector<std::string> fetch_project_skills(MYSQL* conn, unsigned long long project_id) {
    std::vector<std::string> skills;
    const char* q = "SELECT s.name FROM project_skills ps JOIN skills s ON ps.skill_id = s.id WHERE ps.project_id = ?";
    MYSQL_STMT* stmt = mysql_stmt_init(conn);
    if (!stmt) return skills;
    if (mysql_stmt_prepare(stmt, q, static_cast<unsigned long>(strlen(q))) != 0) {
        mysql_stmt_close(stmt);
        return skills;
    }
    MYSQL_BIND p[1]{};
    p[0].buffer_type = MYSQL_TYPE_LONGLONG; p[0].buffer = &project_id; p[0].is_unsigned = 1;
    mysql_stmt_bind_param(stmt, p);
    mysql_stmt_execute(stmt);
    mysql_stmt_store_result(stmt);

    char skill_name[128]{};
    unsigned long snl = 0;
    MYSQL_BIND r[1]{};
    r[0].buffer_type = MYSQL_TYPE_STRING; r[0].buffer = skill_name; r[0].buffer_length = sizeof(skill_name)-1; r[0].length = &snl;
    mysql_stmt_bind_result(stmt, r);
    while (mysql_stmt_fetch(stmt) == 0) {
        skill_name[snl] = '\0';
        skills.push_back(std::string(skill_name));
    }
    mysql_stmt_close(stmt);
    return skills;
}

void save_user_skills(MYSQL* conn, unsigned long long user_id, const std::vector<std::string>& skills) {
    if (skills.empty()) return;
    const char* del_q = "DELETE FROM user_skills WHERE user_id = ?";
    MYSQL_STMT* del_stmt = mysql_stmt_init(conn);
    if (del_stmt) {
        if (mysql_stmt_prepare(del_stmt, del_q, static_cast<unsigned long>(strlen(del_q))) == 0) {
            MYSQL_BIND p[1]{};
            p[0].buffer_type = MYSQL_TYPE_LONGLONG; p[0].buffer = &user_id; p[0].is_unsigned = 1;
            mysql_stmt_bind_param(del_stmt, p);
            mysql_stmt_execute(del_stmt);
        }
        mysql_stmt_close(del_stmt);
    }

    for (const auto& raw_s : skills) {
        std::string s = raw_s;
        while (!s.empty() && (s.front() == ' ' || s.front() == '	')) s.erase(s.begin());
        while (!s.empty() && (s.back() == ' ' || s.back() == '	')) s.pop_back();
        if (s.empty() || s.size() > 80) continue;

        char escaped_name[170]{};
        mysql_real_escape_string(conn, escaped_name, s.c_str(), static_cast<unsigned long>(s.size()));
        std::string ins_skill = "INSERT IGNORE INTO skills (name) VALUES ('" + std::string(escaped_name) + "')";
        mysql_query(conn, ins_skill.c_str());

        std::string sel_skill = "SELECT id FROM skills WHERE name = '" + std::string(escaped_name) + "' LIMIT 1";
        if (mysql_query(conn, sel_skill.c_str()) == 0) {
            MYSQL_RES* r = mysql_store_result(conn);
            if (r) {
                MYSQL_ROW row = mysql_fetch_row(r);
                if (row && row[0]) {
                    unsigned long long sid = std::strtoull(row[0], nullptr, 10);
                    std::string ins_us = "INSERT IGNORE INTO user_skills (user_id, skill_id, proficiency) VALUES (" +
                                         std::to_string(user_id) + ", " + std::to_string(sid) + ", 'intermediate')";
                    mysql_query(conn, ins_us.c_str());
                }
                mysql_free_result(r);
            }
        }
    }
}

void save_project_skills(MYSQL* conn, unsigned long long project_id, const std::vector<std::string>& skills) {
    if (skills.empty()) return;
    for (const auto& raw_s : skills) {
        std::string s = raw_s;
        while (!s.empty() && (s.front() == ' ' || s.front() == '	')) s.erase(s.begin());
        while (!s.empty() && (s.back() == ' ' || s.back() == '	')) s.pop_back();
        if (s.empty() || s.size() > 80) continue;

        char escaped_name[170]{};
        mysql_real_escape_string(conn, escaped_name, s.c_str(), static_cast<unsigned long>(s.size()));
        std::string ins_skill = "INSERT IGNORE INTO skills (name) VALUES ('" + std::string(escaped_name) + "')";
        mysql_query(conn, ins_skill.c_str());

        std::string sel_skill = "SELECT id FROM skills WHERE name = '" + std::string(escaped_name) + "' LIMIT 1";
        if (mysql_query(conn, sel_skill.c_str()) == 0) {
            MYSQL_RES* r = mysql_store_result(conn);
            if (r) {
                MYSQL_ROW row = mysql_fetch_row(r);
                if (row && row[0]) {
                    unsigned long long sid = std::strtoull(row[0], nullptr, 10);
                    std::string ins_ps = "INSERT IGNORE INTO project_skills (project_id, skill_id, required_level) VALUES (" +
                                         std::to_string(project_id) + ", " + std::to_string(sid) + ", 'beginner')";
                    mysql_query(conn, ins_ps.c_str());
                }
                mysql_free_result(r);
            }
        }
    }
}


double hours_since(const std::string& mysql_timestamp) {

    struct std::tm tm_val = {};
    int y, mo, d, h, mi, s;
    if (std::sscanf(mysql_timestamp.c_str(), "%d-%d-%d %d:%d:%d", &y, &mo, &d, &h, &mi, &s) == 6) {
        tm_val.tm_year = y - 1900;
        tm_val.tm_mon = mo - 1;
        tm_val.tm_mday = d;
        tm_val.tm_hour = h;
        tm_val.tm_min = mi;
        tm_val.tm_sec = s;
        tm_val.tm_isdst = -1;
        std::time_t then = std::mktime(&tm_val);
        if (then != -1) {
            auto now = std::chrono::system_clock::now();
            auto then_tp = std::chrono::system_clock::from_time_t(then);
            double secs = std::chrono::duration<double>(now - then_tp).count();
            return secs / 3600.0;
        }
    }
    return 0.0;
}

std::string hash_password(const std::string& password) {
    const int iterations = 600000;
    unsigned char salt[16];
    unsigned char hash[32];
    if (RAND_bytes(salt, 16) != 1) {
        throw std::runtime_error("Salt generation failed");
    }
    if (PKCS5_PBKDF2_HMAC(
            password.c_str(),
            static_cast<int>(password.size()),
            salt,
            16,
            iterations,
            EVP_sha256(),
            32,
            hash) != 1) {
        throw std::runtime_error("Password hashing failed");
    }
    std::ostringstream result;
    result << iterations << "$";
    for (unsigned char byte : salt) {
        result << std::hex << std::setw(2)
               << std::setfill('0') << static_cast<int>(byte);
    }
    result << "$";
    for (unsigned char byte : hash) {
        result << std::hex << std::setw(2)
               << std::setfill('0') << static_cast<int>(byte);
    }
    return result.str();
}

bool verify_password(
    const std::string& password,
    const std::string& stored_hash) {

    size_t first_separator = stored_hash.find('$');

    if (first_separator == std::string::npos) {
        return false;
    }

    size_t second_separator =
        stored_hash.find('$', first_separator + 1);

    if (second_separator == std::string::npos) {
        return false;
    }

    if (stored_hash.find('$', second_separator + 1)
        != std::string::npos) {
        return false;
    }

    std::string iteration_text =
        stored_hash.substr(0, first_separator);

    std::string salt_hex =
        stored_hash.substr(
            first_separator + 1,
            second_separator - first_separator - 1
        );

    std::string hash_hex =
        stored_hash.substr(second_separator + 1);

    if (iteration_text.empty() ||
        salt_hex.size() != 32 ||
        hash_hex.size() != 64) {
        return false;
    }

    int iterations = 0;

    for (char ch : iteration_text) {
        if (ch < '0' || ch > '9') {
            return false;
        }

        if (iterations > 1000000) {
            return false;
        }

        iterations = iterations * 10 + (ch - '0');
    }

    if (iterations != 600000) {
        return false;
    }

    auto hex_to_bytes = [](const std::string& hex,
                           unsigned char* output) -> bool {

        auto hex_value = [](char ch) -> int {
            if (ch >= '0' && ch <= '9') {
                return ch - '0';
            }

            if (ch >= 'a' && ch <= 'f') {
                return ch - 'a' + 10;
            }

            if (ch >= 'A' && ch <= 'F') {
                return ch - 'A' + 10;
            }

            return -1;
        };

        for (size_t i = 0; i < hex.size(); i += 2) {
            int high = hex_value(hex[i]);
            int low = hex_value(hex[i + 1]);

            if (high < 0 || low < 0) {
                return false;
            }

            output[i / 2] =
                static_cast<unsigned char>(high * 16 + low);
        }

        return true;
    };

    unsigned char salt[16];
    unsigned char original_hash[32];
    unsigned char generated_hash[32];

    if (!hex_to_bytes(salt_hex, salt) ||
        !hex_to_bytes(hash_hex, original_hash)) {
        return false;
    }

    if (PKCS5_PBKDF2_HMAC(
            password.c_str(),
            static_cast<int>(password.size()),
            salt,
            16,
            iterations,
            EVP_sha256(),
            32,
            generated_hash) != 1) {

        return false;
    }

    return CRYPTO_memcmp(
        generated_hash,
        original_hash,
        32
    ) == 0;
}
struct AuthSession {
    std::uint64_t user_id;
    std::chrono::steady_clock::time_point expires_at;
};

std::unordered_map<std::string, AuthSession> sessions;
std::mutex sessions_mutex;

std::string create_session(std::uint64_t user_id) {

    unsigned char random_bytes[32];

    if (RAND_bytes(random_bytes, sizeof(random_bytes)) != 1) {
        throw std::runtime_error("Token generation failed");
    }

    std::ostringstream token;

    for (unsigned char byte : random_bytes) {
        token << std::hex
              << std::setw(2)
              << std::setfill('0')
              << static_cast<int>(byte);
    }

    std::string access_token = token.str();

    {
        std::lock_guard<std::mutex> lock(sessions_mutex);

        auto now = std::chrono::steady_clock::now();

        for (auto it = sessions.begin(); it != sessions.end();) {
            if (it->second.expires_at <= now) {
                it = sessions.erase(it);
            } else {
                ++it;
            }
        }

        sessions[access_token] = {
            user_id,
            now + std::chrono::hours(2)
        };
    }

    return access_token;
}

bool authenticate_token(
    const std::string& token,
    std::uint64_t& authenticated_user_id
) {

    if (token.empty()) {
        return false;
    }

    std::lock_guard<std::mutex> lock(sessions_mutex);

    auto it = sessions.find(token);

    if (it == sessions.end()) {
        return false;
    }

    if (it->second.expires_at <=
        std::chrono::steady_clock::now()) {

        sessions.erase(it);
        return false;
    }

    authenticated_user_id = it->second.user_id;

    return true;
}
int main()
{
    crow::SimpleApp app;
    CROW_ROUTE(app, "/health")
    ([]() {
        crow::json::wvalue response;
        response["status"] = "ok";
        response["message"] = "TeamForge backend live";
        return response;
    });
    CROW_ROUTE(app, "/api/status")
    ([]() {
        crow::json::wvalue response;
        response["app"] = "TeamForge";
        response["status"] = "running";
        response["phase"] = "Backend Development";
        return response;
    });

CROW_ROUTE(app, "/api/projects/<int>/apply")
.methods(crow::HTTPMethod::POST)
([](const crow::request& req, int id) -> crow::response {

    if (id <= 0) {
        return json_response(400, {
            {"error", "Invalid project ID"}
        });
    }

    std::string auth_header =
        req.get_header_value("Authorization");

    const std::string prefix = "Bearer ";

    if (auth_header.rfind(prefix, 0) != 0) {
        return json_response(401, {
            {"error", "Authorization token required"}
        });
    }

    std::string token = auth_header.substr(prefix.size());

    std::uint64_t authenticated_user_id = 0;

    if (!authenticate_token(token, authenticated_user_id)) {
        return json_response(401, {
            {"error", "Invalid or expired token"}
        });
    }

    auto body = crow::json::load(req.body);

    if (!body) {
        return json_response(400, {
            {"error", "Invalid JSON request body"}
        });
    }

    std::string message = "";

    if (body.has("message")) {
        if (body["message"].t() != crow::json::type::String) {
            return json_response(400, {
                {"error", "Message must be a string"}
            });
        }

        message = body["message"].s();

        if (message.size() > 2000) {
            return json_response(400, {
                {"error", "Application message is too long"}
            });
        }
    }

    const char* password =
        std::getenv("TEAMFORGE_DB_PASSWORD");

    if (password == nullptr) {
        return json_response(500, {
            {"error", "Database password is not configured"}
        });
    }

    MYSQL* connection = mysql_init(nullptr);

    if (connection == nullptr) {
        return json_response(500, {
            {"error", "Could not initialize MySQL"}
        });
    }

    if (mysql_real_connect(
            connection,
            get_db_host(),
            get_db_user(),
            password,
            get_db_name(),
            get_db_port(),
            nullptr,
            0) == nullptr) {

        std::cerr << mysql_error(connection) << '\n';
        mysql_close(connection);

        return json_response(500, {
            {"error", "Database connection failed"}
        });
    }

    mysql_set_character_set(connection, "utf8mb4");

    MYSQL_STMT* check_stmt = mysql_stmt_init(connection);

    if (check_stmt == nullptr) {
        mysql_close(connection);

        return json_response(500, {
            {"error", "Could not initialize SQL statement"}
        });
    }

    const char* check_query =
        "SELECT p.created_by, p.status, p.max_members, "
        "(SELECT COUNT(1) FROM team_members tm WHERE tm.project_id = p.id), "
        "EXISTS(SELECT 1 FROM team_members tm "
        "WHERE tm.project_id = p.id AND tm.user_id = ?), "
        "COALESCE(a.status, '') "
        "FROM projects p "
        "LEFT JOIN applications a "
        "ON a.project_id = p.id AND a.user_id = ? "
        "WHERE p.id = ?";

    if (mysql_stmt_prepare(
            check_stmt,
            check_query,
            static_cast<unsigned long>(std::strlen(check_query))) != 0) {

        std::cerr << mysql_stmt_error(check_stmt) << '\n';
        mysql_stmt_close(check_stmt);
        mysql_close(connection);

        return json_response(500, {
            {"error", "Could not prepare project check"}
        });
    }

    unsigned long long user_id =
        static_cast<unsigned long long>(authenticated_user_id);

    long long project_id = id;

    MYSQL_BIND check_params[3]{};

    check_params[0].buffer_type = MYSQL_TYPE_LONGLONG;
    check_params[0].buffer = &user_id;
    check_params[0].is_unsigned = 1;

    check_params[1].buffer_type = MYSQL_TYPE_LONGLONG;
    check_params[1].buffer = &user_id;
    check_params[1].is_unsigned = 1;

    check_params[2].buffer_type = MYSQL_TYPE_LONGLONG;
    check_params[2].buffer = &project_id;

    if (mysql_stmt_bind_param(check_stmt, check_params) != 0 ||
        mysql_stmt_execute(check_stmt) != 0) {

        std::cerr << mysql_stmt_error(check_stmt) << '\n';
        mysql_stmt_close(check_stmt);
        mysql_close(connection);

        return json_response(500, {
            {"error", "Could not check project"}
        });
    }

    unsigned long long project_owner_id = 0;
    char project_status[32]{};
    unsigned long project_status_length = 0;
    unsigned long long max_members = 0;
    unsigned long long current_members = 0;
    signed char is_member = 0;
    char application_status[16]{};
    unsigned long application_status_length = 0;

    MYSQL_BIND check_results[6]{};

    check_results[0].buffer_type = MYSQL_TYPE_LONGLONG;
    check_results[0].buffer = &project_owner_id;
    check_results[0].is_unsigned = 1;

    check_results[1].buffer_type = MYSQL_TYPE_STRING;
    check_results[1].buffer = project_status;
    check_results[1].buffer_length = sizeof(project_status);
    check_results[1].length = &project_status_length;

    check_results[2].buffer_type = MYSQL_TYPE_LONGLONG;
    check_results[2].buffer = &max_members;
    check_results[2].is_unsigned = 1;

    check_results[3].buffer_type = MYSQL_TYPE_LONGLONG;
    check_results[3].buffer = &current_members;
    check_results[3].is_unsigned = 1;

    check_results[4].buffer_type = MYSQL_TYPE_TINY;
    check_results[4].buffer = &is_member;

    check_results[5].buffer_type = MYSQL_TYPE_STRING;
    check_results[5].buffer = application_status;
    check_results[5].buffer_length = sizeof(application_status);
    check_results[5].length = &application_status_length;

    if (mysql_stmt_bind_result(check_stmt, check_results) != 0) {
        mysql_stmt_close(check_stmt);
        mysql_close(connection);

        return json_response(500, {
            {"error", "Could not bind project results"}
        });
    }

    int fetch_result = mysql_stmt_fetch(check_stmt);

    if (fetch_result == MYSQL_NO_DATA) {
        mysql_stmt_close(check_stmt);
        mysql_close(connection);

        return json_response(404, {
            {"error", "Project not found"}
        });
    }

    if (fetch_result != 0) {
        std::cerr << mysql_stmt_error(check_stmt) << '\n';
        mysql_stmt_close(check_stmt);
        mysql_close(connection);

        return json_response(500, {
            {"error", "Could not retrieve project details"}
        });
    }

    std::string current_project_status(
        project_status, project_status_length);

    std::string current_application_status(
        application_status, application_status_length);

    mysql_stmt_close(check_stmt);

    if (project_owner_id == user_id) {
        mysql_close(connection);

        return json_response(403, {
            {"error", "Project owners cannot apply to their own projects"}
        });
    }

    if (current_project_status != "open") {
        mysql_close(connection);

        return json_response(409, {
            {"error", "This project is not accepting applications"}
        });
    }

    if (is_member != 0) {
        mysql_close(connection);

        return json_response(409, {
            {"error", "You are already a member of this project"}
        });
    }

    if (current_members >= max_members) {
        mysql_close(connection);

        return json_response(409, {
            {"error", "Project has reached maximum member capacity"}
        });
    }

    if (current_application_status == "pending" ||
        current_application_status == "accepted") {

        mysql_close(connection);

        return json_response(409, {
            {"error", "You already have an active application"}
        });
    }

    auto user_skills = fetch_user_skills(connection, user_id);

    std::string user_dsa = "none";
    int user_exp = 0;
    {
        MYSQL_STMT* us = mysql_stmt_init(connection);
        const char* uq = "SELECT exp_yrs, dsa_experience FROM users WHERE user_id = ?";
        mysql_stmt_prepare(us, uq, static_cast<unsigned long>(strlen(uq)));
        MYSQL_BIND up[1]{};
        up[0].buffer_type = MYSQL_TYPE_LONGLONG; up[0].buffer = &user_id; up[0].is_unsigned = 1;
        mysql_stmt_bind_param(us, up);
        mysql_stmt_execute(us);
        int e = 0; char d[32]{}; unsigned long dl = 0;
        MYSQL_BIND ur[2]{};
        ur[0].buffer_type = MYSQL_TYPE_LONG; ur[0].buffer = &e;
        ur[1].buffer_type = MYSQL_TYPE_STRING; ur[1].buffer = d; ur[1].buffer_length = sizeof(d)-1; ur[1].length = &dl;
        mysql_stmt_bind_result(us, ur);
        if (mysql_stmt_fetch(us) == 0) {
            d[dl] = '\0';
            user_exp = e;
            user_dsa = std::string(d);
        }
        mysql_stmt_close(us);
    }

    auto proj_skills = fetch_project_skills(connection, static_cast<unsigned long long>(id));

    teamforge::CandidateProfile candidate;
    candidate.user_id = user_id;
    candidate.exp_yrs = user_exp;
    candidate.dsa_experience = user_dsa;
    candidate.skills = user_skills;

    teamforge::ProjectRequirements proj_req;
    proj_req.project_id = static_cast<std::uint64_t>(id);
    proj_req.required_skills = proj_skills;
    proj_req.min_exp_yrs = 0;
    proj_req.min_dsa = "beginner";

    auto match = teamforge::MatchingEngine::evaluate_match(candidate, proj_req, 0.0, APPLICATION_LEASE_HOURS);
    int computed_score = match.compatibility_score;

    if (current_application_status == "rejected") {
        MYSQL_STMT* resubmit_stmt = mysql_stmt_init(connection);

        if (resubmit_stmt == nullptr) {
            mysql_close(connection);
            return json_response(500, {
                {"error", "Could not initialize application statement"}
            });
        }

        const char* resubmit_query =
            "UPDATE applications SET message = ?, priority_score = ?, status = 'pending', updated_at = CURRENT_TIMESTAMP "
            "WHERE project_id = ? AND user_id = ?";

        if (mysql_stmt_prepare(
                resubmit_stmt,
                resubmit_query,
                static_cast<unsigned long>(std::strlen(resubmit_query))) != 0) {

            std::cerr << mysql_stmt_error(resubmit_stmt) << '\n';
            mysql_stmt_close(resubmit_stmt);
            mysql_close(connection);

            return json_response(500, {
                {"error", "Could not prepare application resubmission"}
            });
        }

        unsigned long message_length =
            static_cast<unsigned long>(message.size());

        MYSQL_BIND resubmit_params[4]{};

        resubmit_params[0].buffer_type = MYSQL_TYPE_STRING;
        resubmit_params[0].buffer = message.data();
        resubmit_params[0].buffer_length = message_length;
        resubmit_params[0].length = &message_length;

        resubmit_params[1].buffer_type = MYSQL_TYPE_LONG;
        resubmit_params[1].buffer = &computed_score;

        resubmit_params[2].buffer_type = MYSQL_TYPE_LONGLONG;
        resubmit_params[2].buffer = &project_id;

        resubmit_params[3].buffer_type = MYSQL_TYPE_LONGLONG;
        resubmit_params[3].buffer = &user_id;
        resubmit_params[3].is_unsigned = 1;

        if (mysql_stmt_bind_param(resubmit_stmt, resubmit_params) != 0 ||
            mysql_stmt_execute(resubmit_stmt) != 0) {

            std::cerr << "Resubmission query failed: "
                      << mysql_stmt_error(resubmit_stmt) << '\n';

            mysql_stmt_close(resubmit_stmt);
            mysql_close(connection);

            return json_response(500, {
                {"error", "Could not resubmit application"}
            });
        }

        mysql_stmt_close(resubmit_stmt);
        mysql_close(connection);

        crow::json::wvalue response;
        response["message"] = "Application resubmitted successfully";
        response["status"] = "pending";
        response["compatibility_score"] = computed_score;
        response["lease_hours"] = APPLICATION_LEASE_HOURS;

        return json_response(200, std::move(response));
    }

    MYSQL_STMT* insert_stmt = mysql_stmt_init(connection);

    if (insert_stmt == nullptr) {
        mysql_close(connection);

        return json_response(500, {
            {"error", "Could not initialize application statement"}
        });
    }

    const char* insert_query =
        "INSERT INTO applications "
        "(project_id, user_id, message, priority_score, status) "
        "VALUES (?, ?, ?, ?, 'pending')";

    if (mysql_stmt_prepare(
            insert_stmt,
            insert_query,
            static_cast<unsigned long>(std::strlen(insert_query))) != 0) {

        std::cerr << mysql_stmt_error(insert_stmt) << '\n';
        mysql_stmt_close(insert_stmt);
        mysql_close(connection);

        return json_response(500, {
            {"error", "Could not prepare application query"}
        });
    }

    unsigned long message_length =
        static_cast<unsigned long>(message.size());

    MYSQL_BIND insert_params[4]{};

    insert_params[0].buffer_type = MYSQL_TYPE_LONGLONG;
    insert_params[0].buffer = &project_id;

    insert_params[1].buffer_type = MYSQL_TYPE_LONGLONG;
    insert_params[1].buffer = &user_id;
    insert_params[1].is_unsigned = 1;

    insert_params[2].buffer_type = MYSQL_TYPE_STRING;
    insert_params[2].buffer = message.data();
    insert_params[2].buffer_length = message_length;
    insert_params[2].length = &message_length;

    insert_params[3].buffer_type = MYSQL_TYPE_LONG;
    insert_params[3].buffer = &computed_score;

    if (mysql_stmt_bind_param(insert_stmt, insert_params) != 0 ||
        mysql_stmt_execute(insert_stmt) != 0) {

        std::cerr << "Application query failed: "
                  << mysql_stmt_error(insert_stmt) << '\n';

        mysql_stmt_close(insert_stmt);
        mysql_close(connection);

        return json_response(500, {
            {"error", "Could not submit application"}
        });
    }

    mysql_stmt_close(insert_stmt);
    mysql_close(connection);

    crow::json::wvalue response;
    response["message"] = "Application submitted successfully";
    response["status"] = "pending";
    response["compatibility_score"] = computed_score;
    response["skill_match_pct"] = match.skill_score;
    response["exp_match_pct"] = match.exp_score;
    response["dsa_match_pct"] = match.dsa_score;
    response["lease_hours"] = APPLICATION_LEASE_HOURS;

    crow::json::wvalue::list matched_list;
    for (const auto& sk : match.matching_skills) {
        matched_list.push_back(sk);
    }
    response["matching_skills"] = std::move(matched_list);

    return json_response(201, std::move(response));
});

CROW_ROUTE(app, "/api/projects").methods(crow::HTTPMethod::POST)
([](const crow::request& req) -> crow::response {
     std::string auth_header =
        req.get_header_value("Authorization");

    const std::string prefix = "Bearer ";

    if (auth_header.rfind(prefix, 0) != 0) {
        return json_response(401, {
            {"error", "Authorization token required"}
        });
    }

    std::string token = auth_header.substr(prefix.size());

    std::uint64_t authenticated_user_id = 0;

    if (!authenticate_token(token, authenticated_user_id)) {
        return json_response(401, {
            {"error", "Invalid or expired token"}
        });
    }
    auto body = crow::json::load(req.body);
    if (!body) {
        crow::json::wvalue error;
        error["error"] = "Invalid JSON request body";
        return json_response(400, std::move(error));
    }
    if (!body.has("title") ||
        !body.has("description") ||
        !body.has("domain") ||
        !body.has("max_members")) {
        crow::json::wvalue error;
        error["error"] = "Missing required project fields";
        return json_response(400, std::move(error));
    }

    if (body["title"].t() != crow::json::type::String ||
        body["description"].t() != crow::json::type::String ||
        body["domain"].t() != crow::json::type::String ||
        body["max_members"].t() != crow::json::type::Number) {
        crow::json::wvalue error;
        error["error"] = "Invalid field types";
        return json_response(400, std::move(error));
    }
    std::string title = body["title"].s();
    std::string description = body["description"].s();
    std::string domain = body["domain"].s();
    std::string status = "open";
    if (body.has("status") && body["status"].t() == crow::json::type::String) {
        status = body["status"].s();
    }
    long long created_by = static_cast<long long>(authenticated_user_id);
    long long max_members = body["max_members"].i();
    if (title.empty() || description.empty() || domain.empty() ||
        created_by <= 0 || max_members <= 0 || max_members > 100) {
        crow::json::wvalue error;
        error["error"] = "Invalid project details";
        return json_response(400, std::move(error));
    }
    if (status != "open" &&
        status != "in_progress" &&
        status != "completed" &&
        status != "cancelled") {
        status = "open";
    }
    if (title.size() > 150 || domain.size() > 100) {
        crow::json::wvalue error;
        error["error"] = "Title or domain exceeds allowed length";
        return json_response(400, std::move(error));
    }
    const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");
    if (password == nullptr) {
        crow::json::wvalue error;
        error["error"] = "Database password is not configured";
        return json_response(500, std::move(error));
    }

    MYSQL* connection = mysql_init(nullptr);
    if (connection == nullptr) {
        crow::json::wvalue error;
        error["error"] = "Could not initialize MySQL";
        return json_response(500, std::move(error));
    }
    if (mysql_real_connect(
            connection,
            get_db_host(),
            get_db_user(),
            password,
            get_db_name(),
            get_db_port(),
            nullptr,
            0) == nullptr) {
        std::cerr << mysql_error(connection) << '\n';
        mysql_close(connection);
        crow::json::wvalue error;
        error["error"] = "Database connection failed";
        return json_response(500, std::move(error));
    }
    mysql_set_character_set(connection, "utf8mb4");

    if (mysql_query(connection, "START TRANSACTION") != 0) {
        mysql_close(connection);
        crow::json::wvalue error;
        error["error"] = "Could not start transaction";
        return json_response(500, std::move(error));
    }

    MYSQL_STMT* stmt = mysql_stmt_init(connection);
    if (stmt == nullptr) {
        mysql_query(connection, "ROLLBACK");
        mysql_close(connection);
        crow::json::wvalue error;
        error["error"] = "Could not initialize SQL statement";
        return json_response(500, std::move(error));
    }
    const char* query =
        "INSERT INTO projects "
        "(title, description, domain, created_by, max_members, status) "
        "VALUES (?, ?, ?, ?, ?, ?)";
    if (mysql_stmt_prepare(
            stmt, query,
            static_cast<unsigned long>(std::strlen(query))) != 0) {
        std::cerr << mysql_stmt_error(stmt) << '\n';
        mysql_stmt_close(stmt);
        mysql_query(connection, "ROLLBACK");
        mysql_close(connection);
        crow::json::wvalue error;
        error["error"] = "Could not prepare INSERT query";
        return json_response(500, std::move(error));
    }
    unsigned long title_length = static_cast<unsigned long>(title.size());
    unsigned long description_length =
        static_cast<unsigned long>(description.size());
    unsigned long domain_length = static_cast<unsigned long>(domain.size());
    unsigned long status_length = static_cast<unsigned long>(status.size());
    MYSQL_BIND params[6]{};
    params[0].buffer_type = MYSQL_TYPE_STRING;
    params[0].buffer = title.data();
    params[0].buffer_length = title_length;
    params[0].length = &title_length;

    params[1].buffer_type = MYSQL_TYPE_STRING;
    params[1].buffer = description.data();
    params[1].buffer_length = description_length;
    params[1].length = &description_length;
    params[2].buffer_type = MYSQL_TYPE_STRING;
    params[2].buffer = domain.data();
    params[2].buffer_length = domain_length;
    params[2].length = &domain_length;
    params[3].buffer_type = MYSQL_TYPE_LONGLONG;
    params[3].buffer = &created_by;
    params[4].buffer_type = MYSQL_TYPE_LONGLONG;
    params[4].buffer = &max_members;
    params[5].buffer_type = MYSQL_TYPE_STRING;
    params[5].buffer = status.data();
    params[5].buffer_length = status_length;
    params[5].length = &status_length;
    if (mysql_stmt_bind_param(stmt, params) != 0 ||
        mysql_stmt_execute(stmt) != 0) {
        std::cerr << "INSERT failed: "
                  << mysql_stmt_error(stmt) << '\n';
        mysql_stmt_close(stmt);
        mysql_query(connection, "ROLLBACK");
        mysql_close(connection);
        crow::json::wvalue error;
        error["error"] = "Could not create project";
        return json_response(500, std::move(error));
    }
    std::uint64_t new_id =
        static_cast<std::uint64_t>(mysql_stmt_insert_id(stmt));
    mysql_stmt_close(stmt);

    MYSQL_STMT* member_stmt = mysql_stmt_init(connection);
    if (member_stmt == nullptr) {
        mysql_query(connection, "ROLLBACK");
        mysql_close(connection);
        crow::json::wvalue error;
        error["error"] = "Could not initialize team member statement";
        return json_response(500, std::move(error));
    }

    const char* member_query =
        "INSERT INTO team_members (project_id, user_id, member_role) VALUES (?, ?, 'owner')";
    if (mysql_stmt_prepare(
            member_stmt, member_query,
            static_cast<unsigned long>(std::strlen(member_query))) != 0) {
        std::cerr << mysql_stmt_error(member_stmt) << '\n';
        mysql_stmt_close(member_stmt);
        mysql_query(connection, "ROLLBACK");
        mysql_close(connection);
        crow::json::wvalue error;
        error["error"] = "Could not prepare team member record";
        return json_response(500, std::move(error));
    }

    unsigned long long new_proj_id = new_id;
    unsigned long long owner_uid = static_cast<unsigned long long>(created_by);

    MYSQL_BIND member_params[2]{};
    member_params[0].buffer_type = MYSQL_TYPE_LONGLONG;
    member_params[0].buffer = &new_proj_id;
    member_params[0].is_unsigned = 1;

    member_params[1].buffer_type = MYSQL_TYPE_LONGLONG;
    member_params[1].buffer = &owner_uid;
    member_params[1].is_unsigned = 1;

    if (mysql_stmt_bind_param(member_stmt, member_params) != 0 ||
        mysql_stmt_execute(member_stmt) != 0) {
        std::cerr << "Team member insert failed: "
                  << mysql_stmt_error(member_stmt) << '\n';
        mysql_stmt_close(member_stmt);
        mysql_query(connection, "ROLLBACK");
        mysql_close(connection);
        crow::json::wvalue error;
        error["error"] = "Could not record project ownership";
        return json_response(500, std::move(error));
    }
    mysql_stmt_close(member_stmt);

    std::vector<std::string> req_skills;
    if (body.has("required_skills")) {
        if (body["required_skills"].t() == crow::json::type::List) {
            for (const auto& item : body["required_skills"]) {
                if (item.t() == crow::json::type::String) {
                    req_skills.push_back(item.s());
                }
            }
        } else if (body["required_skills"].t() == crow::json::type::String) {
            std::string s_str = body["required_skills"].s();
            std::stringstream ss(s_str);
            std::string token;
            while (std::getline(ss, token, ',')) {
                if (!token.empty()) req_skills.push_back(token);
            }
        }
    }
    save_project_skills(connection, new_id, req_skills);

    if (mysql_query(connection, "COMMIT") != 0) {
        mysql_query(connection, "ROLLBACK");
        mysql_close(connection);
        crow::json::wvalue error;
        error["error"] = "Transaction commit failed";
        return json_response(500, std::move(error));
    }

    mysql_close(connection);
    crow::json::wvalue response;
    response["message"] = "Project created successfully";
    response["project_id"] = new_id;
    response["title"] = title;
    return json_response(201, std::move(response));
});

    CROW_ROUTE(app, "/api/projects")
    ([](const crow::request& req) -> crow::response {

        const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");

        if (password == nullptr) {
            crow::json::wvalue error;
            error["error"] = "Database password is not configured";
            return json_response(500, std::move(error));
        }
        MYSQL* connection = mysql_init(nullptr);

        if (connection == nullptr) {
            crow::json::wvalue error;
            error["error"] = "Could not initialize MySQL";
            return json_response(500, std::move(error));
        }
        if (mysql_real_connect(
                connection,
                get_db_host(),
                get_db_user(),
                password,
                get_db_name(),
                get_db_port(),
                nullptr,
                0) == nullptr) {

            std::cerr << "MySQL connection failed: "
                      << mysql_error(connection) << '\n';

            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Database connection failed";
            return json_response(500, std::move(error));
        }
        mysql_set_character_set(connection, "utf8mb4");

        std::string query =
            "SELECT p.id, p.title, p.description, p.domain, p.created_by, u.name AS creator_name, "
            "p.max_members, (SELECT COUNT(1) FROM team_members tm WHERE tm.project_id = p.id) AS current_members, "
            "p.status, p.created_at "
            "FROM projects p "
            "JOIN users u ON p.created_by = u.user_id ";

        std::string domain_filter = req.url_params.get("domain") ? req.url_params.get("domain") : "";
        std::string search_query = req.url_params.get("search") ? req.url_params.get("search") : "";

        std::vector<std::string> conditions;
        if (!domain_filter.empty() && domain_filter != "all") {
            char escaped_domain[256]{};
            mysql_real_escape_string(connection, escaped_domain, domain_filter.c_str(), static_cast<unsigned long>(std::min<size_t>(domain_filter.size(), 120)));
            std::string dom_str = escaped_domain;
            std::transform(dom_str.begin(), dom_str.end(), dom_str.begin(), ::tolower);
            if (dom_str == "web") {
                conditions.push_back("(LOWER(p.domain) LIKE '%web%' OR LOWER(p.domain) LIKE '%frontend%')");
            } else if (dom_str == "ai" || dom_str == "ml") {
                conditions.push_back("(LOWER(p.domain) LIKE '%ai%' OR LOWER(p.domain) LIKE '%machine learning%' OR LOWER(p.domain) LIKE '%ml%')");
            } else if (dom_str == "mobile") {
                conditions.push_back("(LOWER(p.domain) LIKE '%mobile%' OR LOWER(p.domain) LIKE '%android%' OR LOWER(p.domain) LIKE '%ios%')");
            } else if (dom_str == "cloud" || dom_str == "devops") {
                conditions.push_back("(LOWER(p.domain) LIKE '%cloud%' OR LOWER(p.domain) LIKE '%devops%')");
            } else if (dom_str == "cybersecurity" || dom_str == "security") {
                conditions.push_back("(LOWER(p.domain) LIKE '%cyber%' OR LOWER(p.domain) LIKE '%security%')");
            } else if (dom_str == "systems" || dom_str == "os") {
                conditions.push_back("(LOWER(p.domain) LIKE '%system%' OR LOWER(p.domain) LIKE '%os%')");
            } else if (dom_str == "blockchain" || dom_str == "web3") {
                conditions.push_back("(LOWER(p.domain) LIKE '%block%' OR LOWER(p.domain) LIKE '%web3%')");
            } else {
                conditions.push_back("(LOWER(p.domain) LIKE '%" + dom_str + "%')");
            }
        }
        if (!search_query.empty()) {
            char escaped_search[256]{};
            mysql_real_escape_string(connection, escaped_search, search_query.c_str(), static_cast<unsigned long>(std::min<size_t>(search_query.size(), 120)));
            conditions.push_back("(p.title LIKE '%" + std::string(escaped_search) + "%' OR p.description LIKE '%" + std::string(escaped_search) + "%')");
        }
        if (!conditions.empty()) {
            query += " WHERE ";
            for (size_t i = 0; i < conditions.size(); i++) {
                query += conditions[i];
                if (i + 1 < conditions.size()) query += " AND ";
            }
        }
        query += " ORDER BY p.created_at DESC";

        if (mysql_query(connection, query.c_str()) != 0) {
            std::cerr << "MySQL query failed: "
                      << mysql_error(connection) << '\n';
            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Could not retrieve projects";
            return json_response(500, std::move(error));
        }
        MYSQL_RES* result = mysql_store_result(connection);
        if (result == nullptr) {
            std::cerr << "Could not read query result: "
                      << mysql_error(connection) << '\n';
            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Could not read project records";
            return json_response(500, std::move(error));
        }
        crow::json::wvalue::list projects;
        MYSQL_ROW row;
        while ((row = mysql_fetch_row(result)) != nullptr) {
            crow::json::wvalue project;
            project["id"] = static_cast<std::uint64_t>(
                std::strtoull(row[0], nullptr, 10));
            project["title"] = row[1] ? row[1] : "";
            project["description"] = row[2] ? row[2] : "";
            project["domain"] = row[3] ? row[3] : "";
            project["created_by"] = static_cast<std::uint64_t>(
                std::strtoull(row[4], nullptr, 10));
            project["creator_name"] = row[5] ? row[5] : "";
            project["max_members"] = std::atoi(row[6]);
            project["current_members"] = std::atoi(row[7]);
            project["status"] = row[8] ? row[8] : "";
            project["created_at"] = row[9] ? row[9] : "";
            projects.push_back(std::move(project));
        }
        mysql_free_result(result);
        mysql_close(connection);
        crow::json::wvalue response;
        response["count"] = static_cast<int>(projects.size());
        response["projects"] = std::move(projects);
        return json_response(200, std::move(response));
    });
    CROW_ROUTE(app, "/api/projects/<int>")
    ([](int id) -> crow::response {
        if (id <= 0) {
            crow::json::wvalue error;
            error["error"] = "Project ID must be positive";
            return json_response(400, std::move(error));
        }
        const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");
        if (password == nullptr) {
            crow::json::wvalue error;
            error["error"] = "Database password is not configured";
            return json_response(500, std::move(error));
        }
        MYSQL* connection = mysql_init(nullptr);
        if (connection == nullptr) {
            crow::json::wvalue error;
            error["error"] = "Could not initialize MySQL";
            return json_response(500, std::move(error));
        }
        if (mysql_real_connect(
                connection,
                get_db_host(),
                get_db_user(),
                password,
                get_db_name(),
                get_db_port(),
                nullptr,
                0) == nullptr) {

            std::cerr << "MySQL connection failed: "
                      << mysql_error(connection) << '\n';

            mysql_close(connection);

            crow::json::wvalue error;
            error["error"] = "Database connection failed";
            return json_response(500, std::move(error));
        }
        mysql_set_character_set(connection, "utf8mb4");
        MYSQL_STMT* stmt = mysql_stmt_init(connection);
        if (stmt == nullptr) {
            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Could not initialize SQL statement";
            return json_response(500, std::move(error));
        }
        const char* query =
            "SELECT p.id, p.title, p.description, p.domain, p.created_by, u.name AS creator_name, "
            "p.max_members, (SELECT COUNT(1) FROM team_members tm WHERE tm.project_id = p.id) AS current_members, "
            "p.status, p.created_at "
            "FROM projects p "
            "JOIN users u ON p.created_by = u.user_id "
            "WHERE p.id = ?";
        if (mysql_stmt_prepare(
                stmt,
                query,
                static_cast<unsigned long>(std::strlen(query))) != 0) {

            std::cerr << mysql_stmt_error(stmt) << '\n';

            mysql_stmt_close(stmt);
            mysql_close(connection);

            crow::json::wvalue error;
            error["error"] = "Could not prepare query";
            return json_response(500, std::move(error));
        }
        unsigned long long project_id =
            static_cast<unsigned long long>(id);

        MYSQL_BIND param[1]{};

        param[0].buffer_type = MYSQL_TYPE_LONGLONG;
        param[0].buffer = &project_id;
        param[0].is_unsigned = 1;

        if (mysql_stmt_bind_param(stmt, param) != 0 ||
            mysql_stmt_execute(stmt) != 0) {

            std::cerr << mysql_stmt_error(stmt) << '\n';

            mysql_stmt_close(stmt);
            mysql_close(connection);

            crow::json::wvalue error;
            error["error"] = "Could not retrieve project";
            return json_response(500, std::move(error));
        }
        if (mysql_stmt_store_result(stmt) != 0) {
            std::cerr << mysql_stmt_error(stmt) << '\n';

            mysql_stmt_close(stmt);
            mysql_close(connection);

            crow::json::wvalue error;
            error["error"] = "Could not store query result";
            return json_response(500, std::move(error));
        }
        MYSQL_RES* metadata = mysql_stmt_result_metadata(stmt);
        if (metadata == nullptr) {
            mysql_stmt_close(stmt);
           mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Could not read query metadata";
            return json_response(500, std::move(error));
        }
        MYSQL_FIELD* fields = mysql_fetch_fields(metadata);
        const int column_count = 10;
        std::vector<std::string> names;
        std::vector<std::vector<char>> buffers(column_count);
        std::vector<unsigned long> lengths(column_count);
        std::vector<MYSQL_BIND> results(column_count);
        for (int i = 0; i < column_count; i++) {
            names.emplace_back(fields[i].name);
            unsigned long capacity = fields[i].length;
            if (capacity < 64) {
                capacity = 64;
            }
            if (capacity > 1024 * 1024) {
                capacity = 1024 * 1024;
            }
            buffers[i].resize(capacity + 1, '\0');
            results[i].buffer_type = MYSQL_TYPE_STRING;
            results[i].buffer = buffers[i].data();
            results[i].buffer_length =
                static_cast<unsigned long>(buffers[i].size());
            results[i].length = &lengths[i];
        }
        mysql_free_result(metadata);
        if (mysql_stmt_bind_result(stmt, results.data()) != 0) {
            std::cerr << mysql_stmt_error(stmt) << '\n';
            mysql_stmt_close(stmt);
            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Could not bind query results";
            return json_response(500, std::move(error));
        }
        int fetch_status = mysql_stmt_fetch(stmt);
        if (fetch_status == MYSQL_NO_DATA) {
            mysql_stmt_close(stmt);
            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Project not found";
            return json_response(404, std::move(error));
        }
        if (fetch_status != 0 && fetch_status != MYSQL_DATA_TRUNCATED) {
            std::cerr << mysql_stmt_error(stmt) << '\n';
            mysql_stmt_close(stmt);
            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Could not fetch project";
            return json_response(500, std::move(error));
        }
        crow::json::wvalue project;
        for (int i = 0; i < column_count; i++) {
            std::string value(
                buffers[i].data(),
                std::min<unsigned long>(
                    lengths[i],
                    static_cast<unsigned long>(buffers[i].size() - 1)
                )
            );
            if (names[i] == "id" || names[i] == "created_by") {
                project[names[i]] =
                    static_cast<std::uint64_t>(
                        std::strtoull(value.c_str(), nullptr, 10)
                    );
            } else if (names[i] == "max_members" || names[i] == "current_members") {
                project[names[i]] = std::atoi(value.c_str());
            } else {
                project[names[i]] = value;
            }
        }
        mysql_stmt_close(stmt);

        std::vector<std::string> p_skills = fetch_project_skills(connection, project_id);
        crow::json::wvalue::list skills_list;
        for (const auto& s : p_skills) {
            skills_list.push_back(s);
        }
        project["required_skills"] = std::move(skills_list);

        mysql_close(connection);
        return json_response(200, std::move(project));
    });
    CROW_ROUTE(app, "/api/projects/<int>").methods(crow::HTTPMethod::PUT)
    ([](const crow::request& req, int id) -> crow::response {

        if (id <= 0) {
            crow::json::wvalue error;
            error["error"] = "Project ID must be positive";
            return json_response(400, std::move(error));
        }

        std::string auth_header = req.get_header_value("Authorization");
        const std::string prefix = "Bearer ";

        if (auth_header.rfind(prefix, 0) != 0) {
            return json_response(401, {
                {"error", "Authorization token required"}
            });
        }

        std::string token = auth_header.substr(prefix.size());
        std::uint64_t authenticated_user_id = 0;

        if (!authenticate_token(token, authenticated_user_id)) {
            return json_response(401, {
                {"error", "Invalid or expired token"}
            });
        }

        auto body = crow::json::load(req.body);

        if (!body) {
            crow::json::wvalue error;
            error["error"] = "Invalid JSON body";
            return json_response(400, std::move(error));
        }

        if (!body.has("title") ||
            !body.has("description") ||
            !body.has("domain") ||
            !body.has("max_members") ||
            !body.has("status")) {

            crow::json::wvalue error;
            error["error"] = "Required fields: title, description, domain, max_members, status";
            return json_response(400, std::move(error));
        }

        if (body["title"].t() != crow::json::type::String ||
            body["description"].t() != crow::json::type::String ||
            body["domain"].t() != crow::json::type::String ||
            body["status"].t() != crow::json::type::String ||
            body["max_members"].t() != crow::json::type::Number) {

            crow::json::wvalue error;
            error["error"] = "Invalid field data types";
            return json_response(400, std::move(error));
        }

        std::string title = body["title"].s();
        std::string description = body["description"].s();
        std::string domain = body["domain"].s();
        std::string status = body["status"].s();
        int max_members = body["max_members"].i();

        if (title.empty() || title.length() > 150 ||
            domain.empty() || domain.length() > 100 ||
            description.empty() || max_members <= 0 || max_members > 100) {

            crow::json::wvalue error;
            error["error"] = "Invalid project field values";
            return json_response(400, std::move(error));
        }

        if (status != "open" &&
            status != "in_progress" &&
            status != "completed" &&
            status != "cancelled") {

            crow::json::wvalue error;
            error["error"] = "Invalid project status";
            return json_response(400, std::move(error));
        }

        const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");

        if (password == nullptr) {
            crow::json::wvalue error;
            error["error"] = "Database password is not configured";
            return json_response(500, std::move(error));
        }

        MYSQL* connection = mysql_init(nullptr);

        if (connection == nullptr) {
            crow::json::wvalue error;
            error["error"] = "Could not initialize MySQL";
            return json_response(500, std::move(error));
        }

        if (mysql_real_connect(
                connection,
                get_db_host(),
                get_db_user(),
                password,
                get_db_name(),
                get_db_port(),
                nullptr,
                CLIENT_FOUND_ROWS) == nullptr) {

            std::cerr << mysql_error(connection) << '\n';
            mysql_close(connection);

            crow::json::wvalue error;
            error["error"] = "Database connection failed";
            return json_response(500, std::move(error));
        }

        mysql_set_character_set(connection, "utf8mb4");

        MYSQL_STMT* check_stmt = mysql_stmt_init(connection);

        if (check_stmt == nullptr) {
            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Could not initialize SQL statement";
            return json_response(500, std::move(error));
        }

        const char* check_query =
            "SELECT created_by, (SELECT COUNT(1) FROM team_members WHERE project_id = projects.id) "
            "FROM projects WHERE id = ?";

        if (mysql_stmt_prepare(
                check_stmt,
                check_query,
                static_cast<unsigned long>(std::strlen(check_query))) != 0) {

            std::cerr << mysql_stmt_error(check_stmt) << '\n';
            mysql_stmt_close(check_stmt);
            mysql_close(connection);

            crow::json::wvalue error;
            error["error"] = "Could not prepare project check";
            return json_response(500, std::move(error));
        }

        unsigned long long check_proj_id = static_cast<unsigned long long>(id);
        MYSQL_BIND check_param[1]{};
        check_param[0].buffer_type = MYSQL_TYPE_LONGLONG;
        check_param[0].buffer = &check_proj_id;
        check_param[0].is_unsigned = 1;

        if (mysql_stmt_bind_param(check_stmt, check_param) != 0 ||
            mysql_stmt_execute(check_stmt) != 0) {

            std::cerr << mysql_stmt_error(check_stmt) << '\n';
            mysql_stmt_close(check_stmt);
            mysql_close(connection);

            crow::json::wvalue error;
            error["error"] = "Could not check project";
            return json_response(500, std::move(error));
        }

        unsigned long long actual_creator_id = 0;
        unsigned long long current_team_size = 0;
        MYSQL_BIND check_result[2]{};

        check_result[0].buffer_type = MYSQL_TYPE_LONGLONG;
        check_result[0].buffer = &actual_creator_id;
        check_result[0].is_unsigned = 1;

        check_result[1].buffer_type = MYSQL_TYPE_LONGLONG;
        check_result[1].buffer = &current_team_size;
        check_result[1].is_unsigned = 1;

        if (mysql_stmt_bind_result(check_stmt, check_result) != 0) {
            mysql_stmt_close(check_stmt);
            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Could not bind check result";
            return json_response(500, std::move(error));
        }

        int check_fetch = mysql_stmt_fetch(check_stmt);
        mysql_stmt_close(check_stmt);

        if (check_fetch == MYSQL_NO_DATA) {
            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Project not found";
            return json_response(404, std::move(error));
        }

        if (actual_creator_id != authenticated_user_id) {
            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "You are not authorized to update this project";
            return json_response(403, std::move(error));
        }

        if (static_cast<unsigned long long>(max_members) < current_team_size) {
            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Cannot set max_members lower than current team size (" +
                             std::to_string(current_team_size) + ")";
            return json_response(400, std::move(error));
        }

        MYSQL_STMT* stmt = mysql_stmt_init(connection);

        if (stmt == nullptr) {
            mysql_close(connection);
            crow::json::wvalue error;
            error["error"] = "Could not initialize SQL statement";
            return json_response(500, std::move(error));
        }

        const char* query =
            "UPDATE projects SET "
            "title = ?, description = ?, domain = ?, "
            "max_members = ?, status = ? "
            "WHERE id = ? AND created_by = ?";

        if (mysql_stmt_prepare(
                stmt,
                query,
                static_cast<unsigned long>(std::strlen(query))) != 0) {

            std::cerr << mysql_stmt_error(stmt) << '\n';
            mysql_stmt_close(stmt);
            mysql_close(connection);

            crow::json::wvalue error;
            error["error"] = "Could not prepare update query";
            return json_response(500, std::move(error));
        }

        unsigned long title_length = static_cast<unsigned long>(title.length());
        unsigned long description_length = static_cast<unsigned long>(description.length());
        unsigned long domain_length = static_cast<unsigned long>(domain.length());
        unsigned long status_length = static_cast<unsigned long>(status.length());
        unsigned long long members = static_cast<unsigned long long>(max_members);
        unsigned long long project_id = static_cast<unsigned long long>(id);
        unsigned long long creator_id = authenticated_user_id;

        MYSQL_BIND params[7]{};

        params[0].buffer_type = MYSQL_TYPE_STRING;
        params[0].buffer = title.data();
        params[0].buffer_length = title_length;
        params[0].length = &title_length;

        params[1].buffer_type = MYSQL_TYPE_STRING;
        params[1].buffer = description.data();
        params[1].buffer_length = description_length;
        params[1].length = &description_length;

        params[2].buffer_type = MYSQL_TYPE_STRING;
        params[2].buffer = domain.data();
        params[2].buffer_length = domain_length;
        params[2].length = &domain_length;

        params[3].buffer_type = MYSQL_TYPE_LONGLONG;
        params[3].buffer = &members;
        params[3].is_unsigned = 1;

        params[4].buffer_type = MYSQL_TYPE_STRING;
        params[4].buffer = status.data();
        params[4].buffer_length = status_length;
        params[4].length = &status_length;

        params[5].buffer_type = MYSQL_TYPE_LONGLONG;
        params[5].buffer = &project_id;
        params[5].is_unsigned = 1;

        params[6].buffer_type = MYSQL_TYPE_LONGLONG;
        params[6].buffer = &creator_id;
        params[6].is_unsigned = 1;

        if (mysql_stmt_bind_param(stmt, params) != 0 ||
            mysql_stmt_execute(stmt) != 0) {

            std::cerr << mysql_stmt_error(stmt) << '\n';

            mysql_stmt_close(stmt);
            mysql_close(connection);

            crow::json::wvalue error;
            error["error"] = "Could not update project";
            return json_response(500, std::move(error));
        }

        my_ulonglong affected_rows = mysql_stmt_affected_rows(stmt);

        mysql_stmt_close(stmt);
        mysql_close(connection);

        if (affected_rows == 0) {
            crow::json::wvalue error;
            error["error"] = "Project not found or no changes made";
            return json_response(200, std::move(error));
        }

        crow::json::wvalue response;
        response["message"] = "Project updated successfully";
        response["project_id"] = id;

        return json_response(200, std::move(response));
    });

CROW_ROUTE(app, "/api/projects/<int>").methods(crow::HTTPMethod::DELETE)
([](const crow::request& req, int id) -> crow::response {
    if (id <= 0) {
        crow::json::wvalue error;
        error["error"] = "Project ID must be positive";
        return json_response(400, std::move(error));
    }

    std::string auth_header =
        req.get_header_value("Authorization");

    const std::string prefix = "Bearer ";

    if (auth_header.rfind(prefix, 0) != 0) {
        return json_response(401, {
            {"error", "Authorization token required"}
        });
    }

    std::string token = auth_header.substr(prefix.size());

    std::uint64_t authenticated_user_id = 0;

    if (!authenticate_token(token, authenticated_user_id)) {
        return json_response(401, {
            {"error", "Invalid or expired token"}
        });
    }

    const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");

    if (password == nullptr) {
        crow::json::wvalue error;
        error["error"] = "Database password is not configured";
        return json_response(500, std::move(error));
    }

    MYSQL* connection = mysql_init(nullptr);

    if (connection == nullptr) {
        crow::json::wvalue error;
        error["error"] = "Could not initialize MySQL";
        return json_response(500, std::move(error));
    }

    if (mysql_real_connect(
            connection,
            get_db_host(),
            get_db_user(),
            password,
            get_db_name(),
            get_db_port(),
            nullptr,
            CLIENT_FOUND_ROWS) == nullptr) {

        std::cerr << mysql_error(connection) << '\n';

        mysql_close(connection);

        crow::json::wvalue error;
        error["error"] = "Database connection failed";
        return json_response(500, std::move(error));
    }

    MYSQL_STMT* stmt = mysql_stmt_init(connection);

    if (stmt == nullptr) {
        mysql_close(connection);

        crow::json::wvalue error;
        error["error"] = "Could not initialize SQL statement";
        return json_response(500, std::move(error));
    }
    const char* query = "DELETE FROM projects WHERE id = ? AND created_by = ?";
    if (mysql_stmt_prepare(
            stmt,
            query,
            static_cast<unsigned long>(std::strlen(query))) != 0) {

        std::cerr << mysql_stmt_error(stmt) << '\n';

        mysql_stmt_close(stmt);
        mysql_close(connection);

        crow::json::wvalue error;
        error["error"] = "Could not prepare delete query";
        return json_response(500, std::move(error));
    }

       unsigned long long project_id =
        static_cast<unsigned long long>(id);
    unsigned long long owner_id =
        static_cast<unsigned long long>(authenticated_user_id);

    MYSQL_BIND param[2]{};

    param[0].buffer_type = MYSQL_TYPE_LONGLONG;
    param[0].buffer = &project_id;
    param[0].is_unsigned = 1;

    param[1].buffer_type = MYSQL_TYPE_LONGLONG;
    param[1].buffer = &owner_id;
    param[1].is_unsigned = 1;

    if (mysql_stmt_bind_param(stmt, param) != 0 ||
        mysql_stmt_execute(stmt) != 0) {

        std::cerr << mysql_stmt_error(stmt) << '\n';

        mysql_stmt_close(stmt);
        mysql_close(connection);

        crow::json::wvalue error;
        error["error"] = "Could not delete project";
        return json_response(500, std::move(error));
    }

    my_ulonglong affected_rows = mysql_stmt_affected_rows(stmt);

    mysql_stmt_close(stmt);
       mysql_close(connection);
    if (affected_rows == 0) {
        crow::json::wvalue error;
        error["error"] =
            "Project not found or you are not authorized to delete it";
        return json_response(404, std::move(error));
    }
    crow::json::wvalue result;
    result["message"] = "Project deleted successfully";
    return json_response(200, std::move(result));
});

CROW_ROUTE(app, "/api/users/register")
.methods(crow::HTTPMethod::POST)
([](const crow::request& req) -> crow::response {

    auto body = crow::json::load(req.body);

    if (!body) {
        crow::json::wvalue error;
        error["error"] = "Invalid JSON request body";
        return json_response(400, std::move(error));
    }

    if (!body.has("name") ||
        !body.has("email") ||
        !body.has("password")) {

        crow::json::wvalue error;
        error["error"] = "Name, email and password are required";
        return json_response(400, std::move(error));
    }

    if (body["name"].t() != crow::json::type::String ||
        body["email"].t() != crow::json::type::String ||
        body["password"].t() != crow::json::type::String) {

        crow::json::wvalue error;
        error["error"] = "Invalid field types";
        return json_response(400, std::move(error));
    }

    std::string name = body["name"].s();
    std::string email = body["email"].s();
    std::string password = body["password"].s();

    if (name.find_first_not_of(" \t\r\n") == std::string::npos ||
        email.find_first_not_of(" \t\r\n") == std::string::npos ||
        password.empty()) {

        crow::json::wvalue error;
        error["error"] = "Fields cannot be empty";
        return json_response(400, std::move(error));
    }

    if (name.size() > 100 ||
        email.size() > 280 ||
        password.size() < 8 ||
        password.size() > 128) {

        crow::json::wvalue error;
        error["error"] = "Invalid field length";
        return json_response(400, std::move(error));
    }

    size_t at = email.find('@');

    if (at == std::string::npos ||
        at == 0 ||
        at == email.size() - 1 ||
        email.find('@', at + 1) != std::string::npos ||
        email.find('.', at + 1) == std::string::npos) {

        crow::json::wvalue error;
        error["error"] = "Invalid email address";
        return json_response(400, std::move(error));
    }

    std::string password_hash;

    try {
        password_hash = hash_password(password);
    }
    catch (const std::exception&) {
        crow::json::wvalue error;
        error["error"] = "Password processing failed";
        return json_response(500, std::move(error));
    }

    const char* db_password =
        std::getenv("TEAMFORGE_DB_PASSWORD");

    if (db_password == nullptr) {
        crow::json::wvalue error;
        error["error"] = "Database password is not configured";
        return json_response(500, std::move(error));
    }

    MYSQL* connection = mysql_init(nullptr);

    if (connection == nullptr) {
        crow::json::wvalue error;
        error["error"] = "Could not initialize MySQL";
        return json_response(500, std::move(error));
    }

    if (mysql_real_connect(
            connection,
            get_db_host(),
            get_db_user(),
            db_password,
            get_db_name(),
            get_db_port(),
            nullptr,
            0) == nullptr) {

        std::cerr << mysql_error(connection) << '\n';
        mysql_close(connection);

        crow::json::wvalue error;
        error["error"] = "Database connection failed";
        return json_response(500, std::move(error));
    }

    mysql_set_character_set(connection, "utf8mb4");

    MYSQL_STMT* stmt = mysql_stmt_init(connection);

    if (stmt == nullptr) {
        mysql_close(connection);

        crow::json::wvalue error;
        error["error"] = "Could not initialize SQL statement";
        return json_response(500, std::move(error));
    }

    const char* query =
        "INSERT INTO users (name, email, password_hash) "
        "VALUES (?, ?, ?)";

    if (mysql_stmt_prepare(
            stmt,
            query,
            static_cast<unsigned long>(std::strlen(query))) != 0) {

        std::cerr << mysql_stmt_error(stmt) << '\n';

        mysql_stmt_close(stmt);
        mysql_close(connection);

        crow::json::wvalue error;
        error["error"] = "Could not prepare registration query";
        return json_response(500, std::move(error));
    }

    unsigned long name_length =
        static_cast<unsigned long>(name.size());

    unsigned long email_length =
        static_cast<unsigned long>(email.size());

    unsigned long hash_length =
        static_cast<unsigned long>(password_hash.size());

    MYSQL_BIND params[3]{};

    params[0].buffer_type = MYSQL_TYPE_STRING;
    params[0].buffer = name.data();
    params[0].buffer_length = name_length;
    params[0].length = &name_length;

    params[1].buffer_type = MYSQL_TYPE_STRING;
    params[1].buffer = email.data();
    params[1].buffer_length = email_length;
    params[1].length = &email_length;

    params[2].buffer_type = MYSQL_TYPE_STRING;
    params[2].buffer = password_hash.data();
    params[2].buffer_length = hash_length;
    params[2].length = &hash_length;

    if (mysql_stmt_bind_param(stmt, params) != 0 ||
        mysql_stmt_execute(stmt) != 0) {

        unsigned int error_code = mysql_stmt_errno(stmt);

        mysql_stmt_close(stmt);
        mysql_close(connection);

        crow::json::wvalue error;

        if (error_code == 1062) {
            error["error"] = "Email is already registered";
            return json_response(409, std::move(error));
        }

        error["error"] = "Registration failed";
        return json_response(500, std::move(error));
    }

    std::uint64_t new_user_id =
        static_cast<std::uint64_t>(
            mysql_stmt_insert_id(stmt));

    mysql_stmt_close(stmt);
    mysql_close(connection);

    crow::json::wvalue response;

    response["message"] = "User registered successfully";
    response["user_id"] = new_user_id;
    response["name"] = name;
    response["email"] = email;
    response["role"] = "student";

    return json_response(201, std::move(response));

});
CROW_ROUTE(app, "/api/users/login")
.methods(crow::HTTPMethod::POST)
([](const crow::request& req) -> crow::response {
    auto body = crow::json::load(req.body);
    if (!body) {
        return json_response(400, {
            {"error", "Invalid JSON"}
        });
    }
    if (!body.has("email") || !body.has("password") ||
        body["email"].t() != crow::json::type::String ||
        body["password"].t() != crow::json::type::String) {
        return json_response(400, {
            {"error", "Email and password are required"}
        });
    }
    std::string email = body["email"].s();
    std::string password = body["password"].s();
    if (email.empty() || password.empty() ||
        email.size() > 280 || password.size() > 128) {
        return json_response(400, {
            {"error", "Invalid email or password"}
        });
    }
    const char* db_password = std::getenv("TEAMFORGE_DB_PASSWORD");
    if (db_password == nullptr) {
        return json_response(500, {
            {"error", "Database configuration missing"}
        });
    }
    MYSQL* conn = mysql_init(nullptr);
    if (conn == nullptr) {
        return json_response(500, {
            {"error", "Database initialization failed"}
        });
    }
    if (!mysql_real_connect(
            conn,
            get_db_host(),
            get_db_user(),
            db_password,
            get_db_name(),
            get_db_port(),
            nullptr,
            0)) {
        mysql_close(conn);
        return json_response(500, {
            {"error", "Database connection failed"}
        });
    }
    mysql_set_character_set(conn, "utf8mb4");
    MYSQL_STMT* stmt = mysql_stmt_init(conn);
    if (stmt == nullptr) {
        mysql_close(conn);
       return json_response(500, {
            {"error", "Statement initialization failed"}
        });
    }
    const char* query =
        "SELECT user_id, name, password_hash, role "
        "FROM users WHERE email = ?";
    if (mysql_stmt_prepare(stmt, query, strlen(query)) != 0) {
        mysql_stmt_close(stmt);
        mysql_close(conn);
        return json_response(500, {
            {"error", "Query preparation failed"}
        });
    }

    MYSQL_BIND param[1]{};
    unsigned long email_length =
        static_cast<unsigned long>(email.size());
    param[0].buffer_type = MYSQL_TYPE_STRING;
    param[0].buffer = email.data();
    param[0].buffer_length = email_length;
    param[0].length = &email_length;
    if (mysql_stmt_bind_param(stmt, param) != 0 ||
        mysql_stmt_execute(stmt) != 0) {
        mysql_stmt_close(stmt);
        mysql_close(conn);
        return json_response(500, {
            {"error", "Login query failed"}
        });
    }

    unsigned long long user_id = 0;
    char name[101]{};
    char password_hash[201]{};
    char role[20]{};
    unsigned long name_length = 0;
    unsigned long hash_length = 0;
    unsigned long role_length = 0;
    MYSQL_BIND result[4]{};
    result[0].buffer_type = MYSQL_TYPE_LONGLONG;
    result[0].buffer = &user_id;
    result[0].is_unsigned = true;
    result[1].buffer_type = MYSQL_TYPE_STRING;
    result[1].buffer = name;
    result[1].buffer_length = sizeof(name) - 1;
    result[1].length = &name_length;
    result[2].buffer_type = MYSQL_TYPE_STRING;
    result[2].buffer = password_hash;
    result[2].buffer_length = sizeof(password_hash) - 1;
    result[2].length = &hash_length;
    result[3].buffer_type = MYSQL_TYPE_STRING;
    result[3].buffer = role;
    result[3].buffer_length = sizeof(role) - 1;
    result[3].length = &role_length;
    if (mysql_stmt_bind_result(stmt, result) != 0) {
        mysql_stmt_close(stmt);
        mysql_close(conn);
        return json_response(500, {
            {"error", "Result binding failed"}
        });
    }
    int fetch_status = mysql_stmt_fetch(stmt);
    if (fetch_status != 0 ||
        name_length >= sizeof(name) ||
        hash_length >= sizeof(password_hash) ||
        role_length >= sizeof(role)) {
        mysql_stmt_close(stmt);
        mysql_close(conn);
        return json_response(401, {
            {"error", "Invalid email or password"}
        });
    }
    name[name_length] = '\0';
    password_hash[hash_length] = '\0';
    role[role_length] = '\0';
    bool valid = false;
    try {
        valid = verify_password(password, password_hash);
    }
    catch (...) {
        valid = false;
    }
    mysql_stmt_close(stmt);
    mysql_close(conn);
    if (!valid) {
        return json_response(401, {
            {"error", "Invalid email or password"}
        });
    }
   std::string access_token;

try {
    access_token = create_session(user_id);
}
catch (...) {
    return json_response(500, {
        {"error", "Token generation failed"}
    });
}

return json_response(200, {
    {"message", "Login successful"},
    {"user_id", user_id},
    {"name", name},
    {"email", email},
    {"role", role},
    {"access_token", access_token},
    {"token_type", "Bearer"}
});
});
CROW_ROUTE(app, "/api/users/<int>")
.methods(crow::HTTPMethod::PUT)
([](const crow::request& req, int user_id) -> crow::response {

    if (user_id <= 0) {
        return json_response(400, {
            {"error", "Invalid user ID"}
        });
    }

    std::string auth_header =
        req.get_header_value("Authorization");

    const std::string prefix = "Bearer ";

    if (auth_header.rfind(prefix, 0) != 0) {
        return json_response(401, {
            {"error", "Authorization token required"}
        });
    }

    std::string token = auth_header.substr(prefix.size());

    std::uint64_t authenticated_user_id = 0;

    if (!authenticate_token(token, authenticated_user_id)) {
        return json_response(401, {
            {"error", "Invalid or expired token"}
        });
    }

    if (authenticated_user_id !=
        static_cast<std::uint64_t>(user_id)) {

        return json_response(403, {
            {"error", "You cannot update another user's profile"}
        });
    }

    auto body = crow::json::load(req.body);

    if (!body) {
        return json_response(400, {
            {"error", "Invalid JSON"}
        });
    }

    if (!body.has("name") ||
        !body.has("bio") ||
        !body.has("github_url") ||
        !body.has("linkedin_url") ||
        !body.has("exp_yrs")) {

        return json_response(400, {
            {"error", "Missing profile fields"}
        });
    }

    if (body["name"].t() != crow::json::type::String ||
        body["bio"].t() != crow::json::type::String ||
        body["github_url"].t() != crow::json::type::String ||
        body["linkedin_url"].t() != crow::json::type::String ||
        body["exp_yrs"].t() != crow::json::type::Number) {

        return json_response(400, {
            {"error", "Invalid field types"}
        });
    }

    std::string name = body["name"].s();
    std::string bio = body["bio"].s();
    std::string github_url = body["github_url"].s();
    std::string linkedin_url = body["linkedin_url"].s();
    std::string status = "free";
    if (body.has("status") && body["status"].t() == crow::json::type::String) {
        status = body["status"].s();
    }
    if (status != "free" && status != "busy") {
        status = "free";
    }

    int exp_yrs = body["exp_yrs"].i();

    std::string dsa_experience = "none";
    if (body.has("dsa_experience")) {
        if (body["dsa_experience"].t() != crow::json::type::String) {
            return json_response(400, {
                {"error", "dsa_experience must be a string"}
            });
        }
        dsa_experience = body["dsa_experience"].s();
        if (dsa_experience != "none" &&
            dsa_experience != "beginner" &&
            dsa_experience != "intermediate" &&
            dsa_experience != "advanced") {
            return json_response(400, {
                {"error", "dsa_experience must be none, beginner, intermediate, or advanced"}
            });
        }
    }

    if (name.empty() ||
        name.find_first_not_of(" \t\r\n") == std::string::npos ||
        name.size() > 100 ||
        bio.size() > 1000 ||
        github_url.size() > 255 ||
        linkedin_url.size() > 255 ||
        exp_yrs < 0 ||
        exp_yrs > 50) {

        return json_response(400, {
            {"error", "Invalid profile data"}
        });
    }

    const char* db_password =
        std::getenv("TEAMFORGE_DB_PASSWORD");

    if (db_password == nullptr) {
        return json_response(500, {
            {"error", "Database configuration missing"}
        });
    }

    MYSQL* conn = mysql_init(nullptr);

    if (conn == nullptr) {
        return json_response(500, {
            {"error", "Database initialization failed"}
        });
    }

    if (!mysql_real_connect(
            conn,
            get_db_host(),
            get_db_user(),
            db_password,
            get_db_name(),
            get_db_port(),
            nullptr,
            0)) {

        mysql_close(conn);

        return json_response(500, {
            {"error", "Database connection failed"}
        });
    }

    mysql_set_character_set(conn, "utf8mb4");

    MYSQL_STMT* stmt = mysql_stmt_init(conn);

    if (stmt == nullptr) {
        mysql_close(conn);

        return json_response(500, {
            {"error", "Statement initialization failed"}
        });
    }

    const char* query =
        "UPDATE users SET "
        "name = ?, bio = ?, github_url = ?, "
        "linkedin_url = ?, exp_yrs = ?, dsa_experience = ?, status = ? "
        "WHERE user_id = ?";

    if (mysql_stmt_prepare(
            stmt,
            query,
            static_cast<unsigned long>(strlen(query))) != 0) {

        mysql_stmt_close(stmt);
        mysql_close(conn);

        return json_response(500, {
            {"error", "Query preparation failed"}
        });
    }

    unsigned long name_length = name.size();
    unsigned long bio_length = bio.size();
    unsigned long github_length = github_url.size();
    unsigned long linkedin_length = linkedin_url.size();
    unsigned long dsa_length = dsa_experience.size();
    unsigned long status_length = status.size();

    unsigned long long db_user_id = authenticated_user_id;

    MYSQL_BIND params[8]{};

    params[0].buffer_type = MYSQL_TYPE_STRING;
    params[0].buffer = name.data();
    params[0].buffer_length = name_length;
    params[0].length = &name_length;

    params[1].buffer_type = MYSQL_TYPE_STRING;
    params[1].buffer = bio.data();
    params[1].buffer_length = bio_length;
    params[1].length = &bio_length;

    params[2].buffer_type = MYSQL_TYPE_STRING;
    params[2].buffer = github_url.data();
    params[2].buffer_length = github_length;
    params[2].length = &github_length;

    params[3].buffer_type = MYSQL_TYPE_STRING;
    params[3].buffer = linkedin_url.data();
    params[3].buffer_length = linkedin_length;
    params[3].length = &linkedin_length;

    params[4].buffer_type = MYSQL_TYPE_LONG;
    params[4].buffer = &exp_yrs;

    params[5].buffer_type = MYSQL_TYPE_STRING;
    params[5].buffer = dsa_experience.data();
    params[5].buffer_length = dsa_length;
    params[5].length = &dsa_length;

    params[6].buffer_type = MYSQL_TYPE_STRING;
    params[6].buffer = status.data();
    params[6].buffer_length = status_length;
    params[6].length = &status_length;

    params[7].buffer_type = MYSQL_TYPE_LONGLONG;
    params[7].buffer = &db_user_id;
    params[7].is_unsigned = true;

    if (mysql_stmt_bind_param(stmt, params) != 0 ||
        mysql_stmt_execute(stmt) != 0) {

        mysql_stmt_close(stmt);
        mysql_close(conn);

        return json_response(500, {
            {"error", "Profile update failed"}
        });
    }

    mysql_stmt_close(stmt);

    if (body.has("skills")) {
        std::vector<std::string> user_skills;
        if (body["skills"].t() == crow::json::type::List) {
            for (const auto& item : body["skills"]) {
                if (item.t() == crow::json::type::String) {
                    user_skills.push_back(item.s());
                }
            }
        } else if (body["skills"].t() == crow::json::type::String) {
            std::stringstream ss(body["skills"].s());
            std::string token;
            while (std::getline(ss, token, ',')) {
                if (!token.empty()) user_skills.push_back(token);
            }
        }
        save_user_skills(conn, db_user_id, user_skills);
    }

    mysql_close(conn);

    return json_response(200, {
        {"message", "Profile updated successfully"},
        {"user_id", db_user_id}
    });

});
CROW_ROUTE(app, "/api/users/<int>")
.methods(crow::HTTPMethod::GET)
([](const crow::request& req, int user_id) -> crow::response {
    if (user_id <= 0) {
        return json_response(400, {
            {"error", "Invalid user ID"}
        });
    }
    std::string auth_header =
        req.get_header_value("Authorization");
    const std::string prefix = "Bearer ";
    if (auth_header.rfind(prefix, 0) != 0) {
        return json_response(401, {
            {"error", "Authorization token required"}
        });
    }

    std::string token = auth_header.substr(prefix.size());
    std::uint64_t authenticated_user_id = 0;
    if (!authenticate_token(token, authenticated_user_id)) {
        return json_response(401, {
            {"error", "Invalid or expired token"}
        });
    }

    const char* db_password =
    std::getenv("TEAMFORGE_DB_PASSWORD");

if (db_password == nullptr) {
    return json_response(500, {
        {"error", "Database configuration missing"}
    });
}
MYSQL* conn = mysql_init(nullptr);
if (conn == nullptr) {
    return json_response(500, {
        {"error", "Database initialization failed"}
    });
}
if (!mysql_real_connect(
        conn,
        get_db_host(),
        get_db_user(),
        db_password,
        get_db_name(),
        get_db_port(),
        nullptr,
        0)) {

    mysql_close(conn);

    return json_response(500, {
        {"error", "Database connection failed"}
    });
}
mysql_set_character_set(conn, "utf8mb4");
MYSQL_STMT* stmt = mysql_stmt_init(conn);
if (stmt == nullptr) {
    mysql_close(conn);
    return json_response(500, {
        {"error", "Statement initialization failed"}
    });
}
const char* query =
    "SELECT user_id, name, email, bio, "
    "github_url, linkedin_url, exp_yrs, dsa_experience, status, role "
    "FROM users WHERE user_id = ?";
if (mysql_stmt_prepare(stmt, query, strlen(query)) != 0) {
    mysql_stmt_close(stmt);
    mysql_close(conn);
    return json_response(500, {
        {"error", "Query preparation failed"}
    });
}
MYSQL_BIND param[1]{};
param[0].buffer_type = MYSQL_TYPE_LONG;
param[0].buffer = &user_id;
if (mysql_stmt_bind_param(stmt, param) != 0) {
    mysql_stmt_close(stmt);
    mysql_close(conn);
    return json_response(500, {
        {"error", "Parameter binding failed"}
    });
}
if (mysql_stmt_execute(stmt) != 0) {
    mysql_stmt_close(stmt);
    mysql_close(conn);

    return json_response(500, {
        {"error", "Query execution failed"}
    });
}
unsigned long long result_user_id = 0;
char name[101]{};
char email[281]{};
char bio[1001]{};
char github_url[256]{};
char linkedin_url[256]{};
char dsa_experience[32]{};
char status[20]{};
char role[20]{};
int exp_yrs = 0;
unsigned long name_length = 0;
unsigned long email_length = 0;
unsigned long bio_length = 0;
unsigned long github_length = 0;
unsigned long linkedin_length = 0;
unsigned long dsa_length = 0;
unsigned long status_length = 0;
unsigned long role_length = 0;
bool bio_null = false;
bool github_null = false;
bool linkedin_null = false;
bool dsa_null = false;
bool status_null = false;
MYSQL_BIND result[10]{};

result[0].buffer_type = MYSQL_TYPE_LONGLONG;
result[0].buffer = &result_user_id;
result[0].is_unsigned = true;
result[1].buffer_type = MYSQL_TYPE_STRING;
result[1].buffer = name;
result[1].buffer_length = sizeof(name) - 1;
result[1].length = &name_length;
result[2].buffer_type = MYSQL_TYPE_STRING;
result[2].buffer = email;
result[2].buffer_length = sizeof(email) - 1;
result[2].length = &email_length;
result[3].buffer_type = MYSQL_TYPE_STRING;
result[3].buffer = bio;
result[3].buffer_length = sizeof(bio) - 1;
result[3].length = &bio_length;
result[3].is_null = &bio_null;
result[4].buffer_type = MYSQL_TYPE_STRING;
result[4].buffer = github_url;
result[4].buffer_length = sizeof(github_url) - 1;
result[4].length = &github_length;
result[4].is_null = &github_null;
result[5].buffer_type = MYSQL_TYPE_STRING;
result[5].buffer = linkedin_url;
result[5].buffer_length = sizeof(linkedin_url) - 1;
result[5].length = &linkedin_length;
result[5].is_null = &linkedin_null;
result[6].buffer_type = MYSQL_TYPE_LONG;
result[6].buffer = &exp_yrs;
result[7].buffer_type = MYSQL_TYPE_STRING;
result[7].buffer = dsa_experience;
result[7].buffer_length = sizeof(dsa_experience) - 1;
result[7].length = &dsa_length;
result[7].is_null = &dsa_null;
result[8].buffer_type = MYSQL_TYPE_STRING;
result[8].buffer = status;
result[8].buffer_length = sizeof(status) - 1;
result[8].length = &status_length;
result[8].is_null = &status_null;
result[9].buffer_type = MYSQL_TYPE_STRING;
result[9].buffer = role;
result[9].buffer_length = sizeof(role) - 1;
result[9].length = &role_length;
if (mysql_stmt_bind_result(stmt, result) != 0) {
    mysql_stmt_close(stmt);
    mysql_close(conn);
    return json_response(500, {
        {"error", "Result binding failed"}
    });
}
int fetch_status = mysql_stmt_fetch(stmt);
if (fetch_status == MYSQL_NO_DATA) {
    mysql_stmt_close(stmt);
    mysql_close(conn);
    return json_response(404, {
        {"error", "User not found"}
    });
}
if (fetch_status != 0) {
    mysql_stmt_close(stmt);
    mysql_close(conn);
    return json_response(500, {
        {"error", "Failed to fetch user"}
    });
}
if (name_length >= sizeof(name) ||
    email_length >= sizeof(email) ||
    bio_length >= sizeof(bio) ||
    github_length >= sizeof(github_url) ||
    linkedin_length >= sizeof(linkedin_url) ||
    dsa_length >= sizeof(dsa_experience) ||
    status_length >= sizeof(status) ||
    role_length >= sizeof(role)) {

    mysql_stmt_close(stmt);
    mysql_close(conn);

    return json_response(500, {
        {"error", "Profile data exceeds buffer size"}
    });
}

name[name_length] = '\0';
email[email_length] = '\0';
bio[bio_length] = '\0';
github_url[github_length] = '\0';
linkedin_url[linkedin_length] = '\0';
dsa_experience[dsa_length] = '\0';
status[status_length] = '\0';
role[role_length] = '\0';
crow::json::wvalue profile;
profile["user_id"] = result_user_id;
profile["name"] = name;
profile["email"] = email;
if (bio_null) {
    profile["bio"] = nullptr;
} else {
    profile["bio"] = bio;
}

if (github_null) {
    profile["github_url"] = nullptr;
} else {
    profile["github_url"] = github_url;
}

if (linkedin_null) {
    profile["linkedin_url"] = nullptr;
} else {
    profile["linkedin_url"] = linkedin_url;
}

profile["exp_yrs"] = exp_yrs;

if (dsa_null) {
    profile["dsa_experience"] = "none";
} else {
    profile["dsa_experience"] = dsa_experience;
}

if (status_null) {
    profile["status"] = nullptr;
} else {
    profile["status"] = status;
}
profile["role"] = role;
mysql_stmt_close(stmt);

std::vector<std::string> user_skills = fetch_user_skills(conn, result_user_id);
crow::json::wvalue::list skills_list;
for (const auto& sk : user_skills) {
    skills_list.push_back(sk);
}
profile["skills"] = std::move(skills_list);

mysql_close(conn);
return json_response(200, std::move(profile));
});


    CROW_ROUTE(app, "/api/users/<int>/skills")
    .methods(crow::HTTPMethod::GET)
    ([](const crow::request& req, int user_id) -> crow::response {
        if (user_id <= 0) return json_response(400, {{"error", "Invalid user ID"}});
        const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");
        if (!password) return json_response(500, {{"error", "Database password not configured"}});
        MYSQL* conn = mysql_init(nullptr);
        if (!conn || !mysql_real_connect(conn, get_db_host(), get_db_user(), password, get_db_name(), get_db_port(), nullptr, 0)) {
            if (conn) mysql_close(conn);
            return json_response(500, {{"error", "Database connection failed"}});
        }
        mysql_set_character_set(conn, "utf8mb4");
        std::vector<std::string> user_skills = fetch_user_skills(conn, static_cast<unsigned long long>(user_id));
        mysql_close(conn);
        crow::json::wvalue::list skills_list;
        for (const auto& s : user_skills) skills_list.push_back(s);
        crow::json::wvalue res;
        res["user_id"] = user_id;
        res["skills"] = std::move(skills_list);
        return json_response(200, std::move(res));
    });

    CROW_ROUTE(app, "/api/users/<int>/skills")
    .methods(crow::HTTPMethod::PUT)
    ([](const crow::request& req, int user_id) -> crow::response {
        if (user_id <= 0) return json_response(400, {{"error", "Invalid user ID"}});
        std::string auth_header = req.get_header_value("Authorization");
        const std::string prefix = "Bearer ";
        if (auth_header.rfind(prefix, 0) != 0) return json_response(401, {{"error", "Authorization token required"}});
        std::string token = auth_header.substr(prefix.size());
        std::uint64_t authenticated_user_id = 0;
        if (!authenticate_token(token, authenticated_user_id)) return json_response(401, {{"error", "Invalid or expired token"}});
        if (authenticated_user_id != static_cast<std::uint64_t>(user_id)) {
            return json_response(403, {{"error", "You cannot update another user's skills"}});
        }
        auto body = crow::json::load(req.body);
        if (!body) return json_response(400, {{"error", "Invalid JSON"}});
        std::vector<std::string> skills;
        if (body.has("skills")) {
            if (body["skills"].t() == crow::json::type::List) {
                for (const auto& item : body["skills"]) {
                    if (item.t() == crow::json::type::String) skills.push_back(item.s());
                }
            } else if (body["skills"].t() == crow::json::type::String) {
                std::stringstream ss(body["skills"].s());
                std::string token;
                while (std::getline(ss, token, ',')) if (!token.empty()) skills.push_back(token);
            }
        }
        const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");
        if (!password) return json_response(500, {{"error", "Database password not configured"}});
        MYSQL* conn = mysql_init(nullptr);
        if (!conn || !mysql_real_connect(conn, get_db_host(), get_db_user(), password, get_db_name(), get_db_port(), nullptr, 0)) {
            if (conn) mysql_close(conn);
            return json_response(500, {{"error", "Database connection failed"}});
        }
        mysql_set_character_set(conn, "utf8mb4");
        save_user_skills(conn, static_cast<unsigned long long>(user_id), skills);
        mysql_close(conn);
        crow::json::wvalue::list skills_list;
        for (const auto& s : skills) skills_list.push_back(s);
        crow::json::wvalue res;
        res["message"] = "Skills updated successfully";
        res["user_id"] = user_id;
        res["skills"] = std::move(skills_list);
        return json_response(200, std::move(res));
    });

    CROW_ROUTE(app, "/api/<path>")
    .methods(crow::HTTPMethod::OPTIONS)
    ([](std::string) {
        crow::response res(204);
        res.set_header("Access-Control-Allow-Origin", "*");
        res.set_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
        res.set_header("Access-Control-Allow-Headers", "Content-Type, Authorization, Accept");
        return res;
    });

    CROW_ROUTE(app, "/api/<path>/<path>")
    .methods(crow::HTTPMethod::OPTIONS)
    ([](std::string, std::string) {
        crow::response res(204);
        res.set_header("Access-Control-Allow-Origin", "*");
        res.set_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
        res.set_header("Access-Control-Allow-Headers", "Content-Type, Authorization, Accept");
        return res;
    });

    CROW_ROUTE(app, "/api/<path>/<path>/<path>")
    .methods(crow::HTTPMethod::OPTIONS)
    ([](std::string, std::string, std::string) {
        crow::response res(204);
        res.set_header("Access-Control-Allow-Origin", "*");
        res.set_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
        res.set_header("Access-Control-Allow-Headers", "Content-Type, Authorization, Accept");
        return res;
    });

    CROW_ROUTE(app, "/api/users/logout")
    .methods(crow::HTTPMethod::POST)
    ([](const crow::request& req) -> crow::response {
        std::string auth_header = req.get_header_value("Authorization");
        const std::string prefix = "Bearer ";
        if (auth_header.rfind(prefix, 0) == 0) {
            std::string token = auth_header.substr(prefix.size());
            std::lock_guard<std::mutex> lock(sessions_mutex);
            sessions.erase(token);
        }
        return json_response(200, {
            {"message", "Logged out successfully"}
        });
    });

    CROW_ROUTE(app, "/api/skills")
    ([]() -> crow::response {
        const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");
        if (password == nullptr) {
            return json_response(500, {{"error", "Database password not configured"}});
        }
        MYSQL* conn = mysql_init(nullptr);
        if (!conn || !mysql_real_connect(conn, get_db_host(), get_db_user(), password, get_db_name(), get_db_port(), nullptr, 0)) {
            if (conn) mysql_close(conn);
            return json_response(500, {{"error", "Database connection failed"}});
        }
        mysql_set_character_set(conn, "utf8mb4");
        if (mysql_query(conn, "SELECT id, name FROM skills ORDER BY name ASC") != 0) {
            mysql_close(conn);
            return json_response(500, {{"error", "Query failed"}});
        }
        MYSQL_RES* res = mysql_store_result(conn);
        crow::json::wvalue::list list;
        MYSQL_ROW row;
        while ((row = mysql_fetch_row(res))) {
            crow::json::wvalue s;
            s["id"] = std::strtoull(row[0], nullptr, 10);
            s["name"] = row[1] ? row[1] : "";
            list.push_back(std::move(s));
        }
        mysql_free_result(res);
        mysql_close(conn);
        crow::json::wvalue response;
        response["skills"] = std::move(list);
        return json_response(200, std::move(response));
    });

    CROW_ROUTE(app, "/api/projects/<int>/members")
    ([](int id) -> crow::response {
        if (id <= 0) return json_response(400, {{"error", "Invalid project ID"}});
        const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");
        if (password == nullptr) return json_response(500, {{"error", "Database password not configured"}});
        MYSQL* conn = mysql_init(nullptr);
        if (!conn || !mysql_real_connect(conn, get_db_host(), get_db_user(), password, get_db_name(), get_db_port(), nullptr, 0)) {
            if (conn) mysql_close(conn);
            return json_response(500, {{"error", "Database connection failed"}});
        }
        mysql_set_character_set(conn, "utf8mb4");
        MYSQL_STMT* stmt = mysql_stmt_init(conn);
        const char* q =
            "SELECT tm.user_id, u.name, u.email, u.bio, u.github_url, u.linkedin_url, u.exp_yrs, u.dsa_experience, tm.member_role, tm.joined_at "
            "FROM team_members tm "
            "JOIN users u ON tm.user_id = u.user_id "
            "WHERE tm.project_id = ? "
            "ORDER BY tm.member_role DESC, tm.joined_at ASC";
        if (mysql_stmt_prepare(stmt, q, static_cast<unsigned long>(strlen(q))) != 0) {
            mysql_stmt_close(stmt);
            mysql_close(conn);
            return json_response(500, {{"error", "Query prepare failed"}});
        }
        unsigned long long pid = id;
        MYSQL_BIND p[1]{};
        p[0].buffer_type = MYSQL_TYPE_LONGLONG;
        p[0].buffer = &pid;
        p[0].is_unsigned = 1;
        mysql_stmt_bind_param(stmt, p);
        if (mysql_stmt_execute(stmt) != 0) {
            mysql_stmt_close(stmt);
            mysql_close(conn);
            return json_response(500, {{"error", "Query execute failed"}});
        }
        mysql_stmt_store_result(stmt);

        unsigned long long uid = 0;
        char name[101]{}, email[281]{}, bio[1001]{}, gh[256]{}, li[256]{}, dsa[32]{}, role[32]{}, joined[64]{};
        int exp = 0;
        unsigned long nl = 0, el = 0, bl = 0, ghl = 0, lil = 0, dsal = 0, rl = 0, jl = 0;
        bool b_null = false, gh_null = false, li_null = false, dsa_null = false;

        MYSQL_BIND r[10]{};
        r[0].buffer_type = MYSQL_TYPE_LONGLONG; r[0].buffer = &uid; r[0].is_unsigned = 1;
        r[1].buffer_type = MYSQL_TYPE_STRING; r[1].buffer = name; r[1].buffer_length = sizeof(name) - 1; r[1].length = &nl;
        r[2].buffer_type = MYSQL_TYPE_STRING; r[2].buffer = email; r[2].buffer_length = sizeof(email) - 1; r[2].length = &el;
        r[3].buffer_type = MYSQL_TYPE_STRING; r[3].buffer = bio; r[3].buffer_length = sizeof(bio) - 1; r[3].length = &bl; r[3].is_null = &b_null;
        r[4].buffer_type = MYSQL_TYPE_STRING; r[4].buffer = gh; r[4].buffer_length = sizeof(gh) - 1; r[4].length = &ghl; r[4].is_null = &gh_null;
        r[5].buffer_type = MYSQL_TYPE_STRING; r[5].buffer = li; r[5].buffer_length = sizeof(li) - 1; r[5].length = &lil; r[5].is_null = &li_null;
        r[6].buffer_type = MYSQL_TYPE_LONG; r[6].buffer = &exp;
        r[7].buffer_type = MYSQL_TYPE_STRING; r[7].buffer = dsa; r[7].buffer_length = sizeof(dsa) - 1; r[7].length = &dsal; r[7].is_null = &dsa_null;
        r[8].buffer_type = MYSQL_TYPE_STRING; r[8].buffer = role; r[8].buffer_length = sizeof(role) - 1; r[8].length = &rl;
        r[9].buffer_type = MYSQL_TYPE_STRING; r[9].buffer = joined; r[9].buffer_length = sizeof(joined) - 1; r[9].length = &jl;

        mysql_stmt_bind_result(stmt, r);
        crow::json::wvalue::list members;
        while (mysql_stmt_fetch(stmt) == 0) {
            name[nl] = '\0'; email[el] = '\0'; bio[bl] = '\0'; gh[ghl] = '\0'; li[lil] = '\0'; dsa[dsal] = '\0'; role[rl] = '\0'; joined[jl] = '\0';
            crow::json::wvalue m;
            m["user_id"] = uid;
            m["name"] = name;
            m["email"] = email;
            m["bio"] = b_null ? nullptr : bio;
            m["github_url"] = gh_null ? nullptr : gh;
            m["linkedin_url"] = li_null ? nullptr : li;
            m["exp_yrs"] = exp;
            m["dsa_experience"] = dsa_null ? "none" : dsa;
            m["member_role"] = role;
            m["joined_at"] = joined;
            members.push_back(std::move(m));
        }
        mysql_stmt_close(stmt);
        mysql_close(conn);
        crow::json::wvalue response;
        response["project_id"] = id;
        response["members"] = std::move(members);
        return json_response(200, std::move(response));
    });

    CROW_ROUTE(app, "/api/projects/<int>/applications")
    ([](const crow::request& req, int project_id) -> crow::response {
        if (project_id <= 0) return json_response(400, {{"error", "Invalid project ID"}});

        std::string auth_header = req.get_header_value("Authorization");
        const std::string prefix = "Bearer ";
        if (auth_header.rfind(prefix, 0) != 0) {
            return json_response(401, {{"error", "Authorization token required"}});
        }
        std::string token = auth_header.substr(prefix.size());
        std::uint64_t authenticated_user_id = 0;
        if (!authenticate_token(token, authenticated_user_id)) {
            return json_response(401, {{"error", "Invalid or expired token"}});
        }

        const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");
        if (password == nullptr) return json_response(500, {{"error", "Database password not configured"}});

        MYSQL* conn = mysql_init(nullptr);
        if (!conn || !mysql_real_connect(conn, get_db_host(), get_db_user(), password, get_db_name(), get_db_port(), nullptr, 0)) {
            if (conn) mysql_close(conn);
            return json_response(500, {{"error", "Database connection failed"}});
        }
        mysql_set_character_set(conn, "utf8mb4");

        MYSQL_STMT* auth_stmt = mysql_stmt_init(conn);
        const char* auth_q = "SELECT created_by FROM projects WHERE id = ?";
        mysql_stmt_prepare(auth_stmt, auth_q, static_cast<unsigned long>(strlen(auth_q)));
        unsigned long long pid = project_id;
        MYSQL_BIND ap[1]{};
        ap[0].buffer_type = MYSQL_TYPE_LONGLONG; ap[0].buffer = &pid; ap[0].is_unsigned = 1;
        mysql_stmt_bind_param(auth_stmt, ap);
        mysql_stmt_execute(auth_stmt);
        unsigned long long creator_id = 0;
        MYSQL_BIND ar[1]{};
        ar[0].buffer_type = MYSQL_TYPE_LONGLONG; ar[0].buffer = &creator_id; ar[0].is_unsigned = 1;
        mysql_stmt_bind_result(auth_stmt, ar);
        if (mysql_stmt_fetch(auth_stmt) != 0) {
            mysql_stmt_close(auth_stmt);
            mysql_close(conn);
            return json_response(404, {{"error", "Project not found"}});
        }
        mysql_stmt_close(auth_stmt);

        if (creator_id != authenticated_user_id) {
            mysql_close(conn);
            return json_response(403, {{"error", "Only project owners can view applications"}});
        }

        MYSQL_STMT* stmt = mysql_stmt_init(conn);
        const char* q =
            "SELECT a.id, a.user_id, u.name, u.email, u.bio, u.exp_yrs, u.dsa_experience, a.message, a.priority_score, a.status, a.created_at "
            "FROM applications a "
            "JOIN users u ON a.user_id = u.user_id "
            "WHERE a.project_id = ? "
            "ORDER BY a.created_at DESC";
        mysql_stmt_prepare(stmt, q, static_cast<unsigned long>(strlen(q)));
        mysql_stmt_bind_param(stmt, ap);
        mysql_stmt_execute(stmt);
        mysql_stmt_store_result(stmt);

        unsigned long long app_id = 0, applicant_id = 0;
        char name[101]{}, email[281]{}, bio[1001]{}, dsa[32]{}, msg[2001]{}, status[32]{}, created_at[64]{};
        int exp = 0, prio = 0;
        unsigned long nl = 0, el = 0, bl = 0, dsal = 0, msgl = 0, stl = 0, cal = 0;
        bool b_null = false, dsa_null = false, msg_null = false;

        MYSQL_BIND r[11]{};
        r[0].buffer_type = MYSQL_TYPE_LONGLONG; r[0].buffer = &app_id; r[0].is_unsigned = 1;
        r[1].buffer_type = MYSQL_TYPE_LONGLONG; r[1].buffer = &applicant_id; r[1].is_unsigned = 1;
        r[2].buffer_type = MYSQL_TYPE_STRING; r[2].buffer = name; r[2].buffer_length = sizeof(name)-1; r[2].length = &nl;
        r[3].buffer_type = MYSQL_TYPE_STRING; r[3].buffer = email; r[3].buffer_length = sizeof(email)-1; r[3].length = &el;
        r[4].buffer_type = MYSQL_TYPE_STRING; r[4].buffer = bio; r[4].buffer_length = sizeof(bio)-1; r[4].length = &bl; r[4].is_null = &b_null;
        r[5].buffer_type = MYSQL_TYPE_LONG; r[5].buffer = &exp;
        r[6].buffer_type = MYSQL_TYPE_STRING; r[6].buffer = dsa; r[6].buffer_length = sizeof(dsa)-1; r[6].length = &dsal; r[6].is_null = &dsa_null;
        r[7].buffer_type = MYSQL_TYPE_STRING; r[7].buffer = msg; r[7].buffer_length = sizeof(msg)-1; r[7].length = &msgl; r[7].is_null = &msg_null;
        r[8].buffer_type = MYSQL_TYPE_LONG; r[8].buffer = &prio;
        r[9].buffer_type = MYSQL_TYPE_STRING; r[9].buffer = status; r[9].buffer_length = sizeof(status)-1; r[9].length = &stl;
        r[10].buffer_type = MYSQL_TYPE_STRING; r[10].buffer = created_at; r[10].buffer_length = sizeof(created_at)-1; r[10].length = &cal;

        mysql_stmt_bind_result(stmt, r);
        crow::json::wvalue::list apps;
        while (mysql_stmt_fetch(stmt) == 0) {
            name[nl] = '\0'; email[el] = '\0'; bio[bl] = '\0'; dsa[dsal] = '\0'; msg[msgl] = '\0'; status[stl] = '\0'; created_at[cal] = '\0';
            crow::json::wvalue item;
            item["id"] = app_id;
            item["user_id"] = applicant_id;
            item["name"] = name;
            item["email"] = email;
            item["bio"] = b_null ? nullptr : bio;
            item["exp_yrs"] = exp;
            item["dsa_experience"] = dsa_null ? "none" : dsa;
            item["message"] = msg_null ? "" : msg;
            item["priority_score"] = prio;
            item["status"] = status;
            item["created_at"] = created_at;

            double hrs = hours_since(created_at);
            double remaining = std::max(0.0, APPLICATION_LEASE_HOURS - hrs);
            bool expired = (std::string(status) == "pending" && hrs >= APPLICATION_LEASE_HOURS);
            int aged_prio = std::min(100, static_cast<int>(prio + std::floor(hrs * teamforge::MatchingEngine::AGING_RATE_PER_HOUR)));

            item["compatibility_score"] = prio;
            item["aged_priority_score"] = aged_prio;
            item["hours_elapsed"] = hrs;
            item["hours_remaining"] = remaining;
            item["is_expired"] = expired;
            item["lease_hours"] = APPLICATION_LEASE_HOURS;

            apps.push_back(std::move(item));
        }
        mysql_stmt_close(stmt);
        mysql_close(conn);

        crow::json::wvalue response;
        response["project_id"] = project_id;
        response["applications"] = std::move(apps);
        return json_response(200, std::move(response));
    });

    CROW_ROUTE(app, "/api/users/<int>/applications")
    ([](const crow::request& req, int user_id) -> crow::response {
        if (user_id <= 0) return json_response(400, {{"error", "Invalid user ID"}});

        std::string auth_header = req.get_header_value("Authorization");
        const std::string prefix = "Bearer ";
        if (auth_header.rfind(prefix, 0) != 0) {
            return json_response(401, {{"error", "Authorization token required"}});
        }
        std::string token = auth_header.substr(prefix.size());
        std::uint64_t authenticated_user_id = 0;
        if (!authenticate_token(token, authenticated_user_id)) {
            return json_response(401, {{"error", "Invalid or expired token"}});
        }
        if (authenticated_user_id != static_cast<std::uint64_t>(user_id)) {
            return json_response(403, {{"error", "You can only view your own applications"}});
        }

        const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");
        if (password == nullptr) return json_response(500, {{"error", "Database password not configured"}});

        MYSQL* conn = mysql_init(nullptr);
        if (!conn || !mysql_real_connect(conn, get_db_host(), get_db_user(), password, get_db_name(), get_db_port(), nullptr, 0)) {
            if (conn) mysql_close(conn);
            return json_response(500, {{"error", "Database connection failed"}});
        }
        mysql_set_character_set(conn, "utf8mb4");

        MYSQL_STMT* stmt = mysql_stmt_init(conn);
        const char* q =
            "SELECT a.id, a.project_id, p.title, p.domain, p.status AS proj_status, a.message, a.status, a.created_at, a.priority_score "
            "FROM applications a "
            "JOIN projects p ON a.project_id = p.id "
            "WHERE a.user_id = ? "
            "ORDER BY a.created_at DESC";
        mysql_stmt_prepare(stmt, q, static_cast<unsigned long>(strlen(q)));
        unsigned long long uid = user_id;
        MYSQL_BIND p[1]{};
        p[0].buffer_type = MYSQL_TYPE_LONGLONG; p[0].buffer = &uid; p[0].is_unsigned = 1;
        mysql_stmt_bind_param(stmt, p);
        mysql_stmt_execute(stmt);
        mysql_stmt_store_result(stmt);

        unsigned long long app_id = 0, proj_id = 0;
        char title[151]{}, domain[101]{}, proj_status[32]{}, msg[2001]{}, app_status[32]{}, created_at[64]{};
        int prio = 0;
        unsigned long tl = 0, dl = 0, psl = 0, msgl = 0, asl = 0, cal = 0;
        bool msg_null = false;

        MYSQL_BIND r[9]{};
        r[0].buffer_type = MYSQL_TYPE_LONGLONG; r[0].buffer = &app_id; r[0].is_unsigned = 1;
        r[1].buffer_type = MYSQL_TYPE_LONGLONG; r[1].buffer = &proj_id; r[1].is_unsigned = 1;
        r[2].buffer_type = MYSQL_TYPE_STRING; r[2].buffer = title; r[2].buffer_length = sizeof(title)-1; r[2].length = &tl;
        r[3].buffer_type = MYSQL_TYPE_STRING; r[3].buffer = domain; r[3].buffer_length = sizeof(domain)-1; r[3].length = &dl;
        r[4].buffer_type = MYSQL_TYPE_STRING; r[4].buffer = proj_status; r[4].buffer_length = sizeof(proj_status)-1; r[4].length = &psl;
        r[5].buffer_type = MYSQL_TYPE_STRING; r[5].buffer = msg; r[5].buffer_length = sizeof(msg)-1; r[5].length = &msgl; r[5].is_null = &msg_null;
        r[6].buffer_type = MYSQL_TYPE_STRING; r[6].buffer = app_status; r[6].buffer_length = sizeof(app_status)-1; r[6].length = &asl;
        r[7].buffer_type = MYSQL_TYPE_STRING; r[7].buffer = created_at; r[7].buffer_length = sizeof(created_at)-1; r[7].length = &cal;
        r[8].buffer_type = MYSQL_TYPE_LONG; r[8].buffer = &prio;

        mysql_stmt_bind_result(stmt, r);
        crow::json::wvalue::list apps;
        while (mysql_stmt_fetch(stmt) == 0) {
            title[tl] = '\0'; domain[dl] = '\0'; proj_status[psl] = '\0'; msg[msgl] = '\0'; app_status[asl] = '\0'; created_at[cal] = '\0';
            crow::json::wvalue item;
            item["id"] = app_id;
            item["project_id"] = proj_id;
            item["project_title"] = title;
            item["project_domain"] = domain;
            item["project_status"] = proj_status;
            item["message"] = msg_null ? "" : msg;
            item["status"] = app_status;
            item["created_at"] = created_at;
            item["priority_score"] = prio;

            double hrs = hours_since(created_at);
            double remaining = std::max(0.0, APPLICATION_LEASE_HOURS - hrs);
            bool expired = (std::string(app_status) == "pending" && hrs >= APPLICATION_LEASE_HOURS);
            int aged_prio = std::min(100, static_cast<int>(prio + std::floor(hrs * teamforge::MatchingEngine::AGING_RATE_PER_HOUR)));

            item["compatibility_score"] = prio;
            item["aged_priority_score"] = aged_prio;
            item["hours_elapsed"] = hrs;
            item["hours_remaining"] = remaining;
            item["is_expired"] = expired;
            item["lease_hours"] = APPLICATION_LEASE_HOURS;

            apps.push_back(std::move(item));
        }
        mysql_stmt_close(stmt);
        mysql_close(conn);

        crow::json::wvalue response;
        response["user_id"] = user_id;
        response["applications"] = std::move(apps);
        return json_response(200, std::move(response));
    });

    CROW_ROUTE(app, "/api/applications/<int>/accept")
    .methods(crow::HTTPMethod::POST)
    ([](const crow::request& req, int application_id) -> crow::response {
        if (application_id <= 0) return json_response(400, {{"error", "Invalid application ID"}});

        std::string auth_header = req.get_header_value("Authorization");
        const std::string prefix = "Bearer ";
        if (auth_header.rfind(prefix, 0) != 0) {
            return json_response(401, {{"error", "Authorization token required"}});
        }
        std::string token = auth_header.substr(prefix.size());
        std::uint64_t authenticated_user_id = 0;
        if (!authenticate_token(token, authenticated_user_id)) {
            return json_response(401, {{"error", "Invalid or expired token"}});
        }

        const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");
        if (password == nullptr) return json_response(500, {{"error", "Database password not configured"}});

        MYSQL* conn = mysql_init(nullptr);
        if (!conn || !mysql_real_connect(conn, get_db_host(), get_db_user(), password, get_db_name(), get_db_port(), nullptr, 0)) {
            if (conn) mysql_close(conn);
            return json_response(500, {{"error", "Database connection failed"}});
        }
        mysql_set_character_set(conn, "utf8mb4");

        if (mysql_query(conn, "START TRANSACTION") != 0) {
            mysql_close(conn);
            return json_response(500, {{"error", "Could not start transaction"}});
        }

        MYSQL_STMT* lock_stmt = mysql_stmt_init(conn);
        const char* lock_q =
            "SELECT a.project_id, a.user_id, a.status, p.created_by, p.max_members, p.status, "
            "(SELECT COUNT(1) FROM team_members tm WHERE tm.project_id = p.id) "
            "FROM applications a "
            "JOIN projects p ON a.project_id = p.id "
            "WHERE a.id = ? FOR UPDATE";
        mysql_stmt_prepare(lock_stmt, lock_q, static_cast<unsigned long>(strlen(lock_q)));
        unsigned long long aid = application_id;
        MYSQL_BIND lp[1]{};
        lp[0].buffer_type = MYSQL_TYPE_LONGLONG; lp[0].buffer = &aid; lp[0].is_unsigned = 1;
        mysql_stmt_bind_param(lock_stmt, lp);
        mysql_stmt_execute(lock_stmt);

        unsigned long long proj_id = 0, applicant_uid = 0, creator_id = 0;
        unsigned long long max_members = 0, current_members = 0;
        char app_status[32]{}, proj_status[32]{};
        unsigned long asl = 0, psl = 0;

        MYSQL_BIND lr[7]{};
        lr[0].buffer_type = MYSQL_TYPE_LONGLONG; lr[0].buffer = &proj_id; lr[0].is_unsigned = 1;
        lr[1].buffer_type = MYSQL_TYPE_LONGLONG; lr[1].buffer = &applicant_uid; lr[1].is_unsigned = 1;
        lr[2].buffer_type = MYSQL_TYPE_STRING; lr[2].buffer = app_status; lr[2].buffer_length = sizeof(app_status)-1; lr[2].length = &asl;
        lr[3].buffer_type = MYSQL_TYPE_LONGLONG; lr[3].buffer = &creator_id; lr[3].is_unsigned = 1;
        lr[4].buffer_type = MYSQL_TYPE_LONGLONG; lr[4].buffer = &max_members; lr[4].is_unsigned = 1;
        lr[5].buffer_type = MYSQL_TYPE_STRING; lr[5].buffer = proj_status; lr[5].buffer_length = sizeof(proj_status)-1; lr[5].length = &psl;
        lr[6].buffer_type = MYSQL_TYPE_LONGLONG; lr[6].buffer = &current_members; lr[6].is_unsigned = 1;

        mysql_stmt_bind_result(lock_stmt, lr);
        int fetch = mysql_stmt_fetch(lock_stmt);
        mysql_stmt_close(lock_stmt);

        if (fetch != 0) {
            mysql_query(conn, "ROLLBACK");
            mysql_close(conn);
            return json_response(404, {{"error", "Application not found"}});
        }

        app_status[asl] = '\0';
        proj_status[psl] = '\0';

        if (creator_id != authenticated_user_id) {
            mysql_query(conn, "ROLLBACK");
            mysql_close(conn);
            return json_response(403, {{"error", "Only the project creator can accept applications"}});
        }

        if (std::string(app_status) != "pending") {
            mysql_query(conn, "ROLLBACK");
            mysql_close(conn);
            return json_response(409, {{"error", "Application is already " + std::string(app_status)}});
        }

        if (current_members >= max_members) {
            mysql_query(conn, "ROLLBACK");
            mysql_close(conn);
            return json_response(409, {{"error", "Project has reached maximum member capacity (" + std::to_string(max_members) + ")"}});
        }

        MYSQL_STMT* up_stmt = mysql_stmt_init(conn);
        const char* up_q = "UPDATE applications SET status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = ?";
        mysql_stmt_prepare(up_stmt, up_q, static_cast<unsigned long>(strlen(up_q)));
        mysql_stmt_bind_param(up_stmt, lp);
        mysql_stmt_execute(up_stmt);
        mysql_stmt_close(up_stmt);

        MYSQL_STMT* tm_stmt = mysql_stmt_init(conn);
        const char* tm_q = "INSERT INTO team_members (project_id, user_id, member_role) VALUES (?, ?, 'member') ON DUPLICATE KEY UPDATE member_role = 'member'";
        mysql_stmt_prepare(tm_stmt, tm_q, static_cast<unsigned long>(strlen(tm_q)));
        MYSQL_BIND tmp[2]{};
        tmp[0].buffer_type = MYSQL_TYPE_LONGLONG; tmp[0].buffer = &proj_id; tmp[0].is_unsigned = 1;
        tmp[1].buffer_type = MYSQL_TYPE_LONGLONG; tmp[1].buffer = &applicant_uid; tmp[1].is_unsigned = 1;
        mysql_stmt_bind_param(tm_stmt, tmp);
        mysql_stmt_execute(tm_stmt);
        mysql_stmt_close(tm_stmt);

        if (current_members + 1 >= max_members) {
            MYSQL_STMT* pstat_stmt = mysql_stmt_init(conn);
            const char* pstat_q = "UPDATE projects SET status = 'in_progress' WHERE id = ?";
            mysql_stmt_prepare(pstat_stmt, pstat_q, static_cast<unsigned long>(strlen(pstat_q)));
            MYSQL_BIND psp[1]{};
            psp[0].buffer_type = MYSQL_TYPE_LONGLONG; psp[0].buffer = &proj_id; psp[0].is_unsigned = 1;
            mysql_stmt_bind_param(pstat_stmt, psp);
            mysql_stmt_execute(pstat_stmt);
            mysql_stmt_close(pstat_stmt);
        }

        mysql_query(conn, "COMMIT");
        mysql_close(conn);

        crow::json::wvalue res;
        res["message"] = "Application accepted successfully";
        res["application_id"] = application_id;
        res["project_id"] = proj_id;
        res["status"] = "accepted";
        res["team_size"] = current_members + 1;
        return json_response(200, std::move(res));
    });

    CROW_ROUTE(app, "/api/applications/<int>/reject")
    .methods(crow::HTTPMethod::POST)
    ([](const crow::request& req, int application_id) -> crow::response {
        if (application_id <= 0) return json_response(400, {{"error", "Invalid application ID"}});

        std::string auth_header = req.get_header_value("Authorization");
        const std::string prefix = "Bearer ";
        if (auth_header.rfind(prefix, 0) != 0) {
            return json_response(401, {{"error", "Authorization token required"}});
        }
        std::string token = auth_header.substr(prefix.size());
        std::uint64_t authenticated_user_id = 0;
        if (!authenticate_token(token, authenticated_user_id)) {
            return json_response(401, {{"error", "Invalid or expired token"}});
        }

        const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");
        if (password == nullptr) return json_response(500, {{"error", "Database password not configured"}});

        MYSQL* conn = mysql_init(nullptr);
        if (!conn || !mysql_real_connect(conn, get_db_host(), get_db_user(), password, get_db_name(), get_db_port(), nullptr, 0)) {
            if (conn) mysql_close(conn);
            return json_response(500, {{"error", "Database connection failed"}});
        }
        mysql_set_character_set(conn, "utf8mb4");

        MYSQL_STMT* stmt = mysql_stmt_init(conn);
        const char* q = "SELECT p.created_by FROM applications a JOIN projects p ON a.project_id = p.id WHERE a.id = ?";
        mysql_stmt_prepare(stmt, q, static_cast<unsigned long>(strlen(q)));
        unsigned long long aid = application_id;
        MYSQL_BIND p[1]{};
        p[0].buffer_type = MYSQL_TYPE_LONGLONG; p[0].buffer = &aid; p[0].is_unsigned = 1;
        mysql_stmt_bind_param(stmt, p);
        mysql_stmt_execute(stmt);
        unsigned long long creator_id = 0;
        MYSQL_BIND r[1]{};
        r[0].buffer_type = MYSQL_TYPE_LONGLONG; r[0].buffer = &creator_id; r[0].is_unsigned = 1;
        mysql_stmt_bind_result(stmt, r);
        if (mysql_stmt_fetch(stmt) != 0) {
            mysql_stmt_close(stmt);
            mysql_close(conn);
            return json_response(404, {{"error", "Application not found"}});
        }
        mysql_stmt_close(stmt);

        if (creator_id != authenticated_user_id) {
            mysql_close(conn);
            return json_response(403, {{"error", "Only the project owner can reject applications"}});
        }

        MYSQL_STMT* up_stmt = mysql_stmt_init(conn);
        const char* up_q = "UPDATE applications SET status = 'rejected', updated_at = CURRENT_TIMESTAMP WHERE id = ?";
        mysql_stmt_prepare(up_stmt, up_q, static_cast<unsigned long>(strlen(up_q)));
        mysql_stmt_bind_param(up_stmt, p);
        mysql_stmt_execute(up_stmt);
        mysql_stmt_close(up_stmt);
        mysql_close(conn);

        crow::json::wvalue res;
        res["message"] = "Application rejected";
        res["application_id"] = application_id;
        res["status"] = "rejected";
        return json_response(200, std::move(res));
    });

    auto run_sim_engine = [](bool force_live) -> crow::response {
        std::vector<os::ScheduledTask> tasks;
        bool is_live = false;
        std::string source_name = "Sample demonstration tasks";

        if (force_live) {
            const char* password = std::getenv("TEAMFORGE_DB_PASSWORD");
            if (password != nullptr) {
                MYSQL* conn = mysql_init(nullptr);
                if (conn && mysql_real_connect(conn, get_db_host(), get_db_user(), password, get_db_name(), get_db_port(), nullptr, 0)) {
                    mysql_set_character_set(conn, "utf8mb4");
                    const char* q = "SELECT a.id, u.name, a.priority_score, a.created_at "
                                    "FROM applications a "
                                    "JOIN users u ON a.user_id = u.user_id "
                                    "WHERE a.status = 'pending' "
                                    "ORDER BY a.created_at ASC LIMIT 15";
                    if (mysql_query(conn, q) == 0) {
                        MYSQL_RES* r = mysql_store_result(conn);
                        if (r) {
                            MYSQL_ROW row;
                            int arrival = 0;
                            while ((row = mysql_fetch_row(r)) != nullptr) {
                                unsigned long long aid = std::strtoull(row[0], nullptr, 10);
                                std::string uname = row[1] ? row[1] : ("Applicant #" + std::to_string(aid));
                                int prio = row[2] ? std::atoi(row[2]) : 70;
                                int burst = (prio % 6) + 2;
                                int prio_level = std::max(1, std::min(10, prio / 10));
                                std::string tid = "APP-" + std::to_string(aid);
                                tasks.push_back({tid, uname, arrival++, burst, prio_level, burst});
                            }
                            mysql_free_result(r);
                        }
                    }
                    if (tasks.empty()) {
                        const char* q_all = "SELECT a.id, u.name, a.priority_score, a.created_at "
                                            "FROM applications a "
                                            "JOIN users u ON a.user_id = u.user_id "
                                            "ORDER BY a.created_at ASC LIMIT 15";
                        if (mysql_query(conn, q_all) == 0) {
                            MYSQL_RES* r = mysql_store_result(conn);
                            if (r) {
                                MYSQL_ROW row;
                                int arrival = 0;
                                while ((row = mysql_fetch_row(r)) != nullptr) {
                                    unsigned long long aid = std::strtoull(row[0], nullptr, 10);
                                    std::string uname = row[1] ? row[1] : ("Applicant #" + std::to_string(aid));
                                    int prio = row[2] ? std::atoi(row[2]) : 70;
                                    int burst = (prio % 6) + 2;
                                    int prio_level = std::max(1, std::min(10, prio / 10));
                                    std::string tid = "APP-" + std::to_string(aid);
                                    tasks.push_back({tid, uname, arrival++, burst, prio_level, burst});
                                }
                                mysql_free_result(r);
                            }
                        }
                    }
                    mysql_close(conn);
                    if (!tasks.empty()) {
                        is_live = true;
                        source_name = "Live MySQL database (applications table)";
                    }
                } else if (conn) {
                    mysql_close(conn);
                }
            }
        }

        if (tasks.empty()) {
            tasks = {
                {"APP-101", "Aarav Sharma (C++ Specialist)", 0, 4, 8, 4},
                {"APP-102", "Diya Verma (React Lead)", 1, 3, 5, 3},
                {"APP-103", "Kabir Singh (ML Researcher)", 2, 6, 9, 6},
                {"APP-104", "Rohan Mehta (Beginner Dev)", 3, 2, 2, 2},
                {"APP-105", "Ananya Sen (Database Engineer)", 4, 5, 7, 5}
            };
        }

        auto fcfs_res = os::ApplicationScheduler::run_fcfs(tasks);
        auto prio_aging_res = os::ApplicationScheduler::run_priority(tasks, true, 2);
        auto rr_res = os::ApplicationScheduler::run_round_robin(tasks, 2);

        crow::json::wvalue res;
        res["status"] = "success";
        res["is_live_data"] = is_live;
        res["data_source"] = source_name;
        res["task_count"] = static_cast<int>(tasks.size());
        res["fcfs"] = fcfs_res.to_json();
        res["priority_with_aging"] = prio_aging_res.to_json();
        res["round_robin"] = rr_res.to_json();
        return json_response(200, std::move(res));
    };

    CROW_ROUTE(app, "/api/os/scheduler/simulate")
    ([run_sim_engine](const crow::request& req) -> crow::response {
        bool force_live = (req.url_params.get("live") != nullptr && std::string(req.url_params.get("live")) == "true");
        return run_sim_engine(force_live);
    });

    CROW_ROUTE(app, "/api/os/scheduler/simulate/live")
    ([run_sim_engine]() -> crow::response {
        return run_sim_engine(true);
    });

    CROW_ROUTE(app, "/api/os/deadlock/simulate")
    ([]() -> crow::response {

        os::WaitForGraph deadlock_wfg;
        deadlock_wfg.add_wait_edge("T1 (Apply Proj-1)", "T2 (Accept Proj-2)");
        deadlock_wfg.add_wait_edge("T2 (Accept Proj-2)", "T3 (Swap Member)");
        deadlock_wfg.add_wait_edge("T3 (Swap Member)", "T1 (Apply Proj-1)");

        auto deadlock_analysis = deadlock_wfg.detect_and_resolve();

        os::WaitForGraph safe_wfg;
        safe_wfg.add_wait_edge("T1 (Apply Proj-1)", "T2 (Accept Proj-2)");
        safe_wfg.add_wait_edge("T2 (Accept Proj-2)", "T3 (Logging Thread)");

        auto safe_analysis = safe_wfg.detect_and_resolve();

        crow::json::wvalue res;
        res["status"] = "success";
        res["deadlock_scenario"] = deadlock_analysis.to_json();
        res["safe_scenario"] = safe_analysis.to_json();
        return json_response(200, std::move(res));
    });
    app.port(get_app_port())
       .multithreaded()
       .run();
}
