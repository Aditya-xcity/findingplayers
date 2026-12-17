# TeamForge — Comprehensive Project Audit

**Document Version:** 1.0.0  
**Audit Date:** November 2026  
**Auditor:** TeamForge Lead Software Architect & Engineering Team  
**Workspace:** `c:\Users\7092a\OneDrive\Documents\TeamForge`  

---

## 1. Executive Summary

TeamForge is an existing university student collaboration and teammate-matching platform built on a C++ Crow backend, MySQL 8 database, and web frontend. This comprehensive technical audit evaluates every file, endpoint, database table, security mechanism, concurrency pattern, build artifact, and deployment configuration currently present in the repository.

### Key Audit Findings:
1. **Working Baseline Confirmed:** The C++ backend compiles cleanly with MSVC 18 on Windows (`teamforge.exe` in `backend-cpp/build-msvc/Debug/teamforge.exe`). Crow 1.3.5, OpenSSL (PBKDF2-HMAC-SHA256), and MySQL C API (`libmysql`) link successfully.
2. **Monolithic "God File" Backend:** The entire backend implementation resides inside a single 2,284-line source file (`backend-cpp/src/main.cpp`). All database interactions, SQL strings, JSON parsing, business logic, routing, and in-memory session maps are combined without architectural layering.
3. **Database Connection Thrashing:** Every incoming HTTP request executes `mysql_init()`, creates a new TCP handshake to MySQL on `127.0.0.1:3306`, and terminates it upon request completion. There is no database connection pool, which causes severe connection latency and socket exhaustion under concurrent workloads.
4. **Critical Schema & SQL Mismatches:**
   - In `database/schema.sql`, `github_url`, `linkedin_url`, and `exp_yrs` are declared `NOT NULL` without default values. In MySQL 8 strict mode, user registration (`POST /api/users/register`) fails with MySQL error 1364 because registration inserts only `name, email, password_hash`.
   - The `users` table lacks a `UNIQUE` constraint or index on `email`. Duplicate emails can be inserted without raising MySQL error 1062.
   - Project creation (`POST /api/projects`) fails to insert the project creator into `team_members` with `member_role = 'owner'`.
5. **Significant Security Vulnerabilities:**
   - `PUT /api/projects/<int>` has **zero authentication or authorization checks**. Any unauthenticated client can overwrite arbitrary project details and reassign project ownership.
   - `GET /api/users/<int>` strictly enforces `authenticated_user_id == user_id`, completely blocking public or teammate profile discovery (User A receives `403 Access Denied` when viewing User B's profile).
   - In-memory session tokens are lost on process restart; no persistent token revocation exists; no `POST /api/users/logout` endpoint is implemented; and session tokens do not store user roles (RBAC is absent).
6. **Operating System Concepts Not Yet Implemented:** CPU scheduling algorithms (FCFS, Priority, Aging, Round Robin), deadlock detection (Wait-For Graph), and safe concurrent application processing are completely absent from the codebase.
7. **Frontend State:** The `frontend/` directory contains legacy multi-page static HTML/CSS/vanilla JS mockups. Per project directive, this legacy frontend will be superseded by a modern React SPA.
8. **DevOps Gaps:** No `Dockerfile`, no `docker-compose.yml`, no automated migrations, hardcoded Windows-specific MySQL paths in `CMakeLists.txt`, and untracked build artifacts in `build-msvc`.

---

## 2. Repository Structure & Inventory

```
TeamForge/
├── .git/                                # Git version control repository (on branch main)
├── .vscode/
│   └── settings.json                    # Points cmake.sourceDirectory to backend-cpp
├── backend-cpp/
│   ├── build/                           # Legacy build directory
│   ├── build-msvc/                      # Visual Studio 18 2026 CMake build tree (contains teamforge.exe)
│   ├── src/
│   │   ├── main.cpp                     # Active backend source (2,284 lines, 12 endpoints)
│   │   └── main_backup_2026-11-11.cpp   # Pre-application-endpoint backup (1,604 lines)
│   ├── .gitignore                       # Git ignore file (missing build-msvc)
│   └── CMakelists.txt                   # CMake build definition (uppercase 'L')
├── database/
│   ├── schema.sql                       # DDL for teamforge_db (7 tables, 83 lines)
│   └── seed.sql                         # Seed data (4 users, 10 skills, 3 projects, applications)
├── docs/                                # Project documentation directory (previously empty)
├── frontend/                            # Legacy vanilla HTML/CSS/JS files (to be superseded by React)
├── README.md                            # 0-byte placeholder
└── TeamForge_Frontend.zip               # Archived zip of legacy frontend assets
```

---

## 3. Existing API Endpoint Audit

A complete line-by-line inspection of `backend-cpp/src/main.cpp` reveals 12 active Crow routes:

| # | HTTP Method | Route URI | Lines in `main.cpp` | Auth Required | Functionality | Status & Identified Issues |
|---|---|---|---|---|---|---|
| 1 | `GET` | `/health` | 272–278 | No | Returns `{"status":"ok", "message":"TeamForge backend live"}` | **Working** |
| 2 | `GET` | `/api/status` | 279–286 | No | Returns application phase and status | **Working** |
| 3 | `POST` | `/api/projects/<int>/apply` | 288–640 | Yes (Bearer) | Submits membership application to project | **Partially Working:** Checks ownership and pending status, but does not check project capacity (`max_members`), lacks database transaction, and mishandles duplicate key status code when message is unchanged. |
| 4 | `POST` | `/api/projects` | 642–810 | Yes (Bearer) | Creates a new project | **Partially Working:** Creates project record but fails to add creator to `team_members` as owner; no project skills attached. |
| 5 | `GET` | `/api/projects` | 812–891 | No | Lists all projects | **Partially Working:** Dumps all rows; lacks pagination, keyword search, domain/skill filtering, member counts, or creator names. |
| 6 | `GET` | `/api/projects/<int>` | 892–1065 | No | Retrieves single project details | **Partially Working:** Returns base project row, but does not fetch team members, required skills, or application status. |
| 7 | `PUT` | `/api/projects/<int>` | 1066–1275 | **None (Missing!)** | Updates project details | **BROKEN / CRITICAL SECURITY HOLE:** No auth check; anyone can overwrite any project or hijack ownership. |
| 8 | `DELETE` | `/api/projects/<int>` | 1277–1408 | Yes (Bearer) | Deletes project if user is creator | **Partially Working:** Works for owner, but admin cannot delete inappropriate projects. |
| 9 | `POST` | `/api/users/register` | 1410–1631 | No | Registers student with PBKDF2 hash | **Partially Working / Schema Conflict:** Password hashing is solid, but `INSERT` omits `github_url`, `linkedin_url`, `exp_yrs` which are `NOT NULL` in `schema.sql`. Fails in strict MySQL mode. |
| 10 | `POST` | `/api/users/login` | 1632–1795 | No | Verifies credentials, returns Bearer token | **Partially Working:** Constant-time verification is secure; however, seeded users have dummy hash `TEST_HASH_NOT_FOR_LOGIN` and cannot log in. Session drops user role. |
| 11 | `PUT` | `/api/users/<int>` | 1796–2044 | Yes (Bearer) | Updates profile (name, bio, links, exp, status) | **Partially Working:** Requires all fields unconditionally; cannot update user skills; lacks DSA experience and previous project fields. |
| 12 | `GET` | `/api/users/<int>` | 2045–2280 | Yes (Bearer) | Retrieves user profile | **BROKEN LOGIC:** Blocks User A from viewing User B (`403 Access denied`). Teammate discovery and applicant inspection are impossible. |

---

## 4. Authentication, Session & Authorization Audit

### 4.1 Password Hashing & Verification
- **Implementation:** Uses OpenSSL `PKCS5_PBKDF2_HMAC` with `EVP_sha256()`, 600,000 iterations, and a 16-byte random salt generated via `RAND_bytes`.
- **Format:** `<iterations>$<salt_hex>$<hash_hex>` (e.g., `600000$32_hex_chars$64_hex_chars`).
- **Comparison:** Constant-time comparison using `CRYPTO_memcmp` prevents timing attacks.
- **Evaluation:** Industry-grade cryptographic hygiene. Well implemented.

### 4.2 In-Memory Session Storage
- **Mechanism:** `std::unordered_map<std::string, AuthSession> sessions` protected by `std::mutex sessions_mutex`.
- **Token:** 32 random bytes (64 hex characters) generated by `RAND_bytes`.
- **Expiration:** 2 hours (`now + std::chrono::hours(2)`).
- **Critical Flaws:**
  1. **Volatile:** Process restarts immediately invalidate all active user sessions.
  2. **Role Loss:** `AuthSession` stores only `user_id` and `expires_at`. The user's role (`student` vs `admin`) is lost, preventing stateless RBAC checks.
  3. **No Logout / Revocation:** There is no endpoint to destroy a token upon user logout.
  4. **No Session Cleanup Thread:** Expired sessions are only cleaned up during new logins (`create_session`), slowly leaking memory if logins cease.

---

## 5. Database Schema & Data Integrity Audit

### 5.1 Tables Present in `database/schema.sql`
1. `users` (user_id, name, email, password_hash, bio, github_url, linkedin_url, exp_yrs, status, role, created_at)
2. `skills` (id, name)
3. `user_skills` (user_id, skill_id, proficiency)
4. `projects` (id, title, description, domain, created_by, max_members, status, created_at)
5. `project_skills` (project_id, skill_id, required_level)
6. `applications` (id, project_id, user_id, message, status, created_at, updated_at)
7. `team_members` (project_id, user_id, member_role, joined_at)

### 5.2 Schema Deficiencies & Inconsistencies
| Table | Column / Constraint | Issue | Impact |
|---|---|---|---|
| `users` | `email` | Missing `UNIQUE` index in `schema.sql` | Multiple accounts can register with identical emails; `ON DUPLICATE KEY` fails to trigger. |
| `users` | `github_url`, `linkedin_url`, `exp_yrs` | Defined as `NOT NULL` without `DEFAULT` | Registration route `INSERT INTO users (name, email, password_hash)` fails in MySQL strict mode (SQL error 1364). |
| `users` | `github_url`, `linkedin_url` | Declared as `VARCHAR(70)` in SQL, but `main.cpp` checks `size > 255` | Long URLs will cause SQL truncation errors (`Data too long for column`). |
| `users` | Missing fields | No DSA experience level, no previous projects table/column | Requirements for student profile completeness cannot be met. |
| `projects` | `team_members` relationship | No trigger or transaction linking creator to `team_members` | Projects exist with 0 recorded team members until manual DB intervention. |
| `seed.sql` | `password_hash` | Contains `'TEST_HASH_NOT_FOR_LOGIN'` | Seeded demo users cannot be used to test login APIs directly. |

---

## 6. Concurrency, Race Conditions & OS Principles

### 6.1 Concurrency Weaknesses in Current Application Logic
- **Project Over-Capacity Race Condition:** When two users apply or when an owner accepts two applications simultaneously for a project with 1 remaining slot, both requests inspect `team_members` count non-atomically. Without `SELECT ... FOR UPDATE` or serializable transactions, both get accepted, violating `max_members`.
- **Connection Storms:** Every Crow worker thread initiates its own unpooled MySQL connection. If 50 concurrent requests arrive, 50 full TLS/TCP MySQL connections are opened concurrently, exhausting socket descriptors.

### 6.2 OS Concepts Implementation Gap
The project requirements specify real-world implementations of:
- **CPU Scheduling Queue:** FCFS, Priority Scheduling, Priority Aging, and Round Robin applied to application processing or teammate matchmaking requests.
- **Deadlock Detection / Avoidance:** Resource Allocation Graph / Wait-For Graph (WFG) tracking competing lock acquisitions.
- **Synchronization:** Mutexes, semaphores, and condition variables managing thread-safe application queues.
*Current Status: 0% implemented (only a single `sessions_mutex` exists).*

---

## 7. Build System & Portability Audit

- **CMake Configuration:** `backend-cpp/CMakelists.txt` hardcodes:
  ```cmake
  set(MYSQL_ROOT "C:/Program Files/MySQL/MySQL Server 8.0")
  add_compile_definitions(_WIN32_WINNT=0x0A00)
  ```
  - Case mismatch: Named `CMakelists.txt` instead of standard `CMakeLists.txt` (breaks on Linux file systems).
  - Non-portable: Hardcoded Windows paths prevent building inside Linux Docker containers.
  - Missing Test Target: No GoogleTest, Catch2, or CTest targets are declared.
- **MSVC Build Verification:**
  - Build command: `cmake --build backend-cpp/build-msvc --config Debug`
  - Result: Built successfully (`teamforge.exe`, 2.5 MB).

---

## 8. Summary of Action Items

1. Create modular backend architecture (`models/`, `repositories/`, `services/`, `controllers/`, `middleware/`, `algorithms/`, `database/`).
2. Implement MySQL connection pool and transaction manager.
3. Fix database schema: add `UNIQUE` to `email`, make profile URLs nullable with `VARCHAR(255)`, add DSA and previous projects.
4. Implement secure RBAC middleware and complete missing authentication endpoints (`logout`, `forgot-password`).
5. Fix critical security bug on `PUT /api/projects/<int>` and authorization on `GET /api/users/<int>`.
6. Implement full project member and application management with transactional capacity enforcement.
7. Implement OS scheduling algorithms (FCFS, Priority + Aging, Round Robin) and Deadlock Detection (WFG).
8. Implement explainable teammate & project matching engine.
9. Build automated test suite (unit, integration, concurrency).
10. Containerize with Docker & Docker Compose and develop React frontend.
