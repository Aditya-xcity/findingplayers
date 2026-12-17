# TeamForge — Technical Implementation Roadmap

**Document Version:** 1.0.0  
**Target Completion:** Production-Ready Portfolio Project  
**Author:** TeamForge Lead Software Architect & Engineering Team  

---

## 1. Development Phases & Milestones

The project is structured into 8 sequential engineering phases. Each phase builds incrementally on verified, working code without disruptive rewrites.

```mermaid
flowchart TD
    P1["Phase 1: Comprehensive Audit & Baseline Documentation (CURRENT)"] --> P2["Phase 2: Database Hardening, Connection Pool & Migrations"]
    P2 --> P3["Phase 3: Backend Modular Refactoring (Clean Layered Architecture)"]
    P3 --> P4["Phase 4: Core Business Logic & Missing Feature Implementation"]
    P4 --> P5["Phase 5: Operating System Concepts (CPU Scheduling & Deadlock WFG)"]
    P5 --> P6["Phase 6: Automated Testing Suite & Concurrency Verification"]
    P6 --> P7["Phase 7: Modern React Frontend Development (12 Views)"]
    P7 --> P8["Phase 8: Dockerization, DevOps & Production Deployment"]
```

---

## 2. Phase-by-Phase Breakdown & Deliverables

### Phase 1: Audit, Baseline Verification & Project Organization *(Completed)*
- **Objective:** Exhaustive audit of all existing backend code, database schema, build configuration, and endpoints; establish documentation baseline.
- **Deliverables:**
  - `docs/PROJECT_AUDIT.md`: In-depth analysis of existing codebase, vulnerabilities, and architectural status.
  - `docs/FEATURE_TRACKER.md`: Comprehensive status matrix across all required capabilities.
  - `docs/ARCHITECTURE.md`: Technical blueprint for modular C++ backend, OS algorithms, and React frontend.
  - `docs/TECHNICAL_ROADMAP.md`: Execution plan and milestone timeline.
- **Estimated Effort:** 4 Hours | **Status:** ✅ Completed

---

### Phase 2: Database Hardening, Connection Pool & Schema Migrations
- **Objective:** Resolve strict-mode MySQL bugs, enforce relational constraints, and replace connection-per-request with a thread-safe connection pool.
- **Key Tasks:**
  1. Add `UNIQUE` constraint to `users.email` and fix `VARCHAR(255)` length for URLs.
  2. Make `github_url`, `linkedin_url`, `exp_yrs` nullable or default-valued to prevent user registration failures under strict SQL mode.
  3. Add `dsa_experience` ENUM and previous project fields.
  4. Fix seed data password hashes so demo users can immediately log in with standard test credentials.
  5. Implement `ConnectionPool` with RAII `PooledConnection` in C++ to eliminate TCP socket exhaustion under load.
  6. Create automated database migration script `database/migrate.sql`.
- **Estimated Effort:** 8 Hours | **Prerequisite:** Approval of Phase 1

---

### Phase 3: Backend Refactoring & Modular Layering
- **Objective:** Deconstruct the 2,284-line monolithic `main.cpp` into decoupled, maintainable layers without breaking existing endpoints.
- **Key Tasks:**
  1. Create folder structure: `config/`, `models/`, `repositories/`, `services/`, `controllers/`, `routes/`, `middleware/`, `utils/`.
  2. Extract data models: `User`, `Project`, `Application`, `Skill`, `Session`.
  3. Extract raw SQL operations into Repositories (`UserRepository`, `ProjectRepository`, `ApplicationRepository`, `SkillRepository`).
  4. Extract business validation and transaction boundaries into Services.
  5. Implement `AuthMiddleware` and `RBACMiddleware` (distinguishing student vs admin roles).
  6. Reorganize `CMakelists.txt` to compile modular translation units cleanly with MSVC.
- **Estimated Effort:** 14 Hours | **Prerequisite:** Phase 2

---

### Phase 4: Core Feature Completion & Bug Fixes
- **Objective:** Implement all missing API endpoints and fix critical security and logic bugs.
- **Key Tasks:**
  1. **Authentication Fixes:** Add `POST /api/users/logout`, forgot-password workflow, and admin login.
  2. **Profile Enhancements:** Allow public profile viewing on `GET /api/users/:id`; add skill management endpoints (`GET/POST/DELETE /api/users/:id/skills`).
  3. **Project Management:** Fix `PUT /api/projects/:id` security vulnerability (enforce owner authorization); auto-add creator to `team_members` on `POST /api/projects`; implement search/filter on `GET /api/projects`.
  4. **Application Management:** Implement incoming applicant review (`GET /api/projects/:id/applications`), my applications (`GET /api/users/:id/applications`), accept application (`POST /api/applications/:id/accept`), reject application (`POST /api/applications/:id/reject`), and withdraw application.
  5. **Team Management:** Add endpoints to list members (`GET /api/projects/:id/members`) and remove/leave team.
  6. **Admin Capabilities:** Implement admin dashboard stats, user moderation, and project deletion.
  7. **Teammate & Team Matching:** Implement deterministic skill matching and explainable compatibility scoring (`GET /api/matching/teammates` and `GET /api/matching/teams`).
- **Estimated Effort:** 18 Hours | **Prerequisite:** Phase 3

---

### Phase 5: Operating System Concepts Implementation
- **Objective:** Implement real, working OS scheduling algorithms, synchronization primitives, and deadlock detection.
- **Key Tasks:**
  1. **Application Queue & CPU Scheduling (`algorithms/scheduler.hpp`):**
     - First-Come, First-Served (FCFS) queue.
     - Priority Scheduling with composite score.
     - Priority Aging routine to prevent starvation of lower-priority applicants.
     - Round Robin (RR) dispatcher for fair cross-project applicant processing.
  2. **Deadlock Detection Engine (`algorithms/deadlock_detector.hpp`):**
     - Maintain an in-memory Wait-For Graph (WFG) of lock acquisitions.
     - Cycle detection algorithm to detect deadlocks across concurrent project applications.
     - Rollback mechanism to terminate cycle-causing transactions.
  3. **Concurrency Control:**
     - `SELECT ... FOR UPDATE` row-level database locking to prevent project over-capacity during concurrent acceptances.
- **Estimated Effort:** 12 Hours | **Prerequisite:** Phase 4

---

### Phase 6: Automated Testing & Verification Suite
- **Objective:** Validate correctness, thread safety, and API contracts through automated tests.
- **Key Tasks:**
  1. Set up C++ testing target in `CMakeLists.txt` (GoogleTest / lightweight test runner).
  2. Unit tests for cryptographic hashing, scheduling algorithms, and deadlock detection.
  3. Integration tests for all 20+ API endpoints (Auth, Projects, Applications, Admin).
  4. Multi-threaded concurrency stress test verifying over-capacity prevention under 50 simultaneous application requests.
- **Estimated Effort:** 10 Hours | **Prerequisite:** Phase 5

---

### Phase 7: Modern React Frontend Development
- **Objective:** Build a responsive, clean, professional React SPA for student collaboration matching the light blue & white design direction.
- **Key Tasks:**
  1. Initialize React frontend with Vite, Tailwind CSS / custom CSS, and React Router.
  2. Build reusable UI components (Navbar, Modal, ProjectCard, StudentCard, Badge, Toast notifications).
  3. Build 12 core pages:
     - Landing page
     - Student registration & Login
     - Student Dashboard
     - Student Profile & Edit Profile (with skills selector)
     - Find a Teammate (with match score breakdown)
     - Find a Team (with project search & filter)
     - Project Details (with members, skills, and application modal)
     - Create Project (with capacity & required skills)
     - Application Management (incoming applicant review with accept/reject & outgoing status)
     - Admin Dashboard (stats, user management, project moderation)
  4. Connect all pages to the live C++ Crow backend via an Axios/Fetch API client with Bearer token authentication.
- **Estimated Effort:** 24 Hours | **Prerequisite:** Phase 4 & Phase 6

---

### Phase 8: Dockerization, Deployment & Documentation
- **Objective:** Ensure single-command reproducibility and full production deployment readiness on any Linux or Windows developer environment.
- **Key Tasks:**
  1. Create multi-stage `Dockerfile` compiling C++ backend with GCC/Clang on Linux.
  2. Create `Dockerfile` for React frontend (Nginx production build).
  3. Create `docker-compose.yml` orchestrating Backend, Frontend, and MySQL 8 with persistent volumes and health checks.
  4. Ensure `CMakeLists.txt` builds portably on both Windows (MSVC) and Linux (GCC/Clang).
  5. Provide complete `README.md`, API documentation, and architecture diagrams.
- **Estimated Effort:** 10 Hours | **Prerequisite:** Phase 7

---

## 3. Total Implementation Effort Estimation

| Phase | Description | Estimated Effort |
|---|---|---|
| **Phase 1** | Audit, Baseline Verification & Documentation | 4 Hours (Done) |
| **Phase 2** | Database Hardening, Connection Pool & Migrations | 8 Hours |
| **Phase 3** | Backend Modular Refactoring | 14 Hours |
| **Phase 4** | Core Feature Completion & Bug Fixes | 18 Hours |
| **Phase 5** | Operating System Concepts (CPU Scheduling, Deadlock WFG) | 12 Hours |
| **Phase 6** | Automated Testing & Concurrency Verification | 10 Hours |
| **Phase 7** | Modern React Frontend (12 Pages + API Integration) | 24 Hours |
| **Phase 8** | Docker, DevOps & Final Deployment Documentation | 10 Hours |
| **Total** | **Complete Full-Stack Application** | **~100 Engineering Hours** |

---

## 4. Immediate Next Step for User Review

Awaiting your review and approval of:
1. `docs/PROJECT_AUDIT.md`
2. `docs/FEATURE_TRACKER.md`
3. `docs/ARCHITECTURE.md`
4. `docs/TECHNICAL_ROADMAP.md`

Once approved, we will immediately initiate **Phase 2: Database Hardening, Connection Pool & Schema Migrations**, starting with non-breaking database improvements and thread-safe connection pooling.
