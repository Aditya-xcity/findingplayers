# TeamForge — Software Architecture Specification

**Document Version:** 1.0.0  
**Status:** Approved Architectural Target  
**System Type:** Modular Monolithic Backend (C++ Crow) + Relational Storage (MySQL 8) + Single Page Application Frontend (React)  

---

## 1. System Overview & Architectural Paradigm

TeamForge connects university students collaborating on technical software projects. The platform requires high throughput, strict relational data integrity, explainable algorithmic matchmaking, thread-safe concurrent application processing, and concrete operating system principles.

To achieve maintainability without microservice overhead, TeamForge utilizes a **Modular Monolith Architecture**. Business domains are separated cleanly into cohesive layers (Controller, Service, Repository, Model), sharing a single process and an internal database connection pool.

```mermaid
graph TD
    Client["Client: React SPA (Desktop & Mobile Browser)"]
    subgraph Backend ["C++ Crow Modular Monolith Backend (:18080)"]
        Routes["HTTP Routing Layer (Crow)"]
        Middleware["Middleware (Auth, RBAC, CORS, Request Logger)"]
        Controllers["Controller Layer (HTTP Serialization & Validation)"]
        Services["Service Layer (Business Logic & Transactions)"]
        OS_Queue["OS Application Queue (FCFS, Priority Aging, Round Robin)"]
        Deadlock_Detector["Deadlock Detection Engine (Wait-For Graph)"]
        Matcher["Matching Engine (Skill & Domain Scoring)"]
        Repos["Repository Layer (SQL Prepared Statements)"]
        Pool["MySQL Connection Pool"]
    end
    DB[("MySQL 8.0 InnoDB Database (:3306)")]

    Client -->|JSON REST over HTTP/1.1| Routes
    Routes --> Middleware
    Middleware --> Controllers
    Controllers --> Services
    Services --> OS_Queue
    Services --> Deadlock_Detector
    Services --> Matcher
    Services --> Repos
    Repos --> Pool
    Pool -->|TCP Connection Pool| DB
```

---

## 2. Directory Layout & Module Responsibilities

The backend transitions from a single `main.cpp` into a decoupled, clean directory structure:

```
backend-cpp/
├── include/                     # Public header interfaces
├── src/
│   ├── main.cpp                 # Server bootstrap & Crow initialization
│   ├── config/                  # Configuration & Environment loading
│   │   ├── env_config.hpp
│   │   └── db_config.hpp
│   ├── database/                # Database pooling & transaction management
│   │   ├── connection_pool.hpp  # Thread-safe MySQL connection pool
│   │   ├── connection_pool.cpp
│   │   ├── db_connection.hpp    # RAII MySQL wrapper
│   │   └── transaction.hpp      # ACID transaction helper
│   ├── models/                  # Domain entity structs & JSON serialization
│   │   ├── user.hpp
│   │   ├── project.hpp
│   │   ├── application.hpp
│   │   ├── skill.hpp
│   │   └── session.hpp
│   ├── repositories/            # Data Access Objects (Raw SQL with Prepared Statements)
│   │   ├── user_repository.hpp
│   │   ├── project_repository.hpp
│   │   ├── application_repository.hpp
│   │   └── skill_repository.hpp
│   ├── services/                # Business logic, validation & coordination
│   │   ├── auth_service.hpp
│   │   ├── user_service.hpp
│   │   ├── project_service.hpp
│   │   ├── application_service.hpp
│   │   ├── matching_service.hpp
│   │   └── admin_service.hpp
│   ├── controllers/             # HTTP handlers (Crow request -> Service -> Crow response)
│   │   ├── auth_controller.hpp
│   │   ├── user_controller.hpp
│   │   ├── project_controller.hpp
│   │   ├── application_controller.hpp
│   │   ├── matching_controller.hpp
│   │   └── admin_controller.hpp
│   ├── routes/                  # Crow route registration
│   │   └── api_routes.hpp
│   ├── middleware/              # Cross-cutting concerns
│   │   ├── auth_middleware.hpp  # Bearer token validation
│   │   ├── rbac_middleware.hpp  # Role verification (Student / Admin)
│   │   └── cors_middleware.hpp  # Cross-Origin headers
│   ├── algorithms/              # Operating System & Matchmaking Algorithms
│   │   ├── scheduler.hpp        # FCFS, Priority with Aging, Round Robin
│   │   ├── deadlock_detector.hpp# Wait-For Graph (WFG) cycle detection
│   │   └── skill_matcher.hpp    # Cosine/Jaccard compatibility scoring
│   └── utils/                   # Utilities
│       ├── crypto.hpp           # PBKDF2 hashing, constant-time compare
│       ├── token.hpp            # Cryptographically secure random tokens
│       └── response.hpp         # Standard JSON response formatters
├── tests/                       # Automated tests
│   ├── unit/                    # Algorithmic & Model tests
│   ├── integration/             # End-to-end API route tests
│   └── concurrency/             # Stress harness for race conditions
└── CMakeLists.txt               # Modular build definition
```

---

## 3. Database Architecture & Relational Engineering

### 3.1 Relational Entity-Relationship Diagram

```mermaid
erDiagram
    USERS ||--o{ USER_SKILLS : possesses
    SKILLS ||--o{ USER_SKILLS : categorized_in
    USERS ||--o{ PROJECTS : creates
    PROJECTS ||--o{ PROJECT_SKILLS : requires
    SKILLS ||--o{ PROJECT_SKILLS : specifies
    USERS ||--o{ APPLICATIONS : submits
    PROJECTS ||--o{ APPLICATIONS : receives
    USERS ||--o{ TEAM_MEMBERS : joins
    PROJECTS ||--o{ TEAM_MEMBERS : includes
    USERS ||--o{ USER_PROJECTS : displays

    USERS {
        BIGINT_UNSIGNED user_id PK
        VARCHAR_100 name
        VARCHAR_255 email UK
        VARCHAR_255 password_hash
        TEXT bio
        VARCHAR_255 github_url
        VARCHAR_255 linkedin_url
        INT exp_yrs
        ENUM dsa_experience
        ENUM status
        ENUM role
        TIMESTAMP created_at
    }

    SKILLS {
        BIGINT_UNSIGNED id PK
        VARCHAR_80 name UK
    }

    USER_SKILLS {
        BIGINT_UNSIGNED user_id PK, FK
        BIGINT_UNSIGNED skill_id PK, FK
        ENUM proficiency
    }

    PROJECTS {
        BIGINT_UNSIGNED id PK
        VARCHAR_150 title
        TEXT description
        VARCHAR_100 domain
        BIGINT_UNSIGNED created_by FK
        INT_UNSIGNED max_members
        ENUM status
        TIMESTAMP created_at
    }

    PROJECT_SKILLS {
        BIGINT_UNSIGNED project_id PK, FK
        BIGINT_UNSIGNED skill_id PK, FK
        ENUM required_level
    }

    APPLICATIONS {
        BIGINT_UNSIGNED id PK
        BIGINT_UNSIGNED project_id FK
        BIGINT_UNSIGNED user_id FK
        TEXT message
        INT priority_score
        ENUM status
        TIMESTAMP created_at
        TIMESTAMP updated_at
    }

    TEAM_MEMBERS {
        BIGINT_UNSIGNED project_id PK, FK
        BIGINT_UNSIGNED user_id PK, FK
        ENUM member_role
        TIMESTAMP joined_at
    }
```

### 3.2 Database Connection Pool
- **Design:** Thread-safe RAII connection pool (`ConnectionPool`) holding pre-allocated MySQL connections.
- **Capacity:** Configurable minimum and maximum connection limits (default min: 5, max: 20).
- **Borrowing:** Worker threads acquire a `PooledConnection` via `std::unique_lock` and `std::condition_variable`.
- **Health Check:** Periodic ping (`mysql_ping`) restores dropped TCP connections transparently.

---

## 4. Operating System Concepts Integration

### 4.1 Application Processing & CPU Scheduling
In a high-activity academic project registration period, project applications must be processed fairly and reliably. TeamForge implements real OS scheduling paradigms:

```mermaid
flowchart TD
    Req["Incoming Project Application"] --> Enqueue["Application Queue (Priority + Aging)"]
    subgraph Scheduler ["Scheduling Dispatcher"]
        FCFS["FCFS Mode: Process by submission timestamp"]
        Priority["Priority Mode: Calculated by skill match & DSA rating"]
        Aging["Aging Routine: Increment priority every tick to avoid starvation"]
        RR["Round-Robin Mode: Equal time-quantum dispatch per project"]
    end
    Enqueue --> Scheduler
    Scheduler --> Worker["Application Worker Thread"]
    Worker --> Exec["Atomically Check Capacity & Update Status"]
```

1. **First-Come, First-Served (FCFS):** Processes applications strictly in order of creation timestamp (`created_at`).
2. **Priority Scheduling:** Assigns a composite priority score based on student skill overlap, experience level, and promptness.
3. **Priority Aging:** Prevents starvation of beginner applicants; applicants waiting in queue have their priority score incrementally increased every cycle.
4. **Round Robin (RR):** Cycles through active projects in discrete time quanta, ensuring no single popular project monopolizes worker processing bandwidth.

### 4.2 Deadlock Detection (Wait-For Graph)
When multiple users apply to or accept members across cross-dependent projects (e.g., student A accepts B on Project 1, while student B accepts A on Project 2), deadlocks can occur over database locks or shared application queue mutexes.
- **Wait-For Graph (WFG):** Maintained in memory as a directed adjacency graph $G = (V, E)$, where $V$ represents transactions/threads and directed edges $E = (T_1 \to T_2)$ indicate that $T_1$ is waiting for a lock held by $T_2$.
- **Detection Algorithm:** Tarjan's or Kosaraju's Cycle Detection Algorithm runs periodically or upon lock wait timeout. If a cycle is detected, the transaction with the lowest cost is aborted and rolled back.

### 4.3 Concurrency Control & Over-Capacity Prevention
To prevent race conditions where two application acceptances occur simultaneously for a project with only 1 slot remaining:
- The acceptance transaction executes:
  ```sql
  START TRANSACTION;
  SELECT p.max_members, COUNT(tm.user_id) AS current_members
  FROM projects p
  LEFT JOIN team_members tm ON p.id = tm.project_id
  WHERE p.id = ? FOR UPDATE;
  
  UPDATE applications SET status = 'accepted' WHERE id = ?;
  INSERT INTO team_members (project_id, user_id, member_role) VALUES (?, ?, 'member');
  COMMIT;
  ```
- The row-level exclusive lock (`FOR UPDATE`) serializes concurrent acceptance requests, completely eliminating race conditions.

---

## 5. Teammate & Team Matching Algorithm

The matching engine computes a deterministic, explainable compatibility score between a student $S$ and a project $P$ (or another student $S_2$):

$$\text{MatchScore}(S, P) = w_{\text{skill}} \cdot \text{SkillOverlap} + w_{\text{domain}} \cdot \text{DomainAffinity} + w_{\text{exp}} \cdot \text{ExpScore} + w_{\text{dsa}} \cdot \text{DSAScore}$$

Where:
- $\text{SkillOverlap}$: Weighted Jaccard index between student skills and required project skills, factoring in proficiency levels.
- $\text{DomainAffinity}$: Binary indicator or cosine match between project domain and student bio/experience.
- $\text{ExpScore}$: Scaled ratio of student experience years to required project maturity.
- **Explainability:** The API outputs an array of clear human-readable factors (e.g., *"Matched on C++ (Advanced), MySQL (Beginner); 100% domain alignment with Web Development"*).

---

## 6. Frontend Architecture (React SPA)

- **Framework:** React with Vite build tool.
- **Styling:** Modern, clean aesthetic matching project specifications:
  - Dominant color palette: Clean whites (`#FFFFFF`, `#F8FAFC`) and crisp light blues (`#0284C7`, `#38BDF8`, `#E0F2FE`).
  - Typography: Clean sans-serif (`Inter`, system font stack).
  - Component hierarchy:
    ```
    src/
    ├── api/             # Axios/Fetch client with Bearer token interceptor
    ├── components/      # Reusable UI (Navbar, ProjectCard, UserCard, Modal, Badge)
    ├── context/         # AuthContext (user, token, role, login, logout)
    ├── pages/           # 12 required views
    │   ├── Landing.jsx
    │   ├── Register.jsx
    │   ├── Login.jsx
    │   ├── Dashboard.jsx
    │   ├── Profile.jsx
    │   ├── EditProfile.jsx
    │   ├── FindTeammate.jsx
    │   ├── FindTeam.jsx
    │   ├── ProjectDetails.jsx
    │   ├── CreateProject.jsx
    │   ├── Applications.jsx
    │   └── AdminDashboard.jsx
    └── App.jsx          # Protected route definitions
    ```

---

## 7. Deployment & DevOps Architecture

```mermaid
flowchart LR
    subgraph Host ["Deployment Environment (Docker Compose)"]
        Nginx["Frontend Web Server (Nginx container :80)"]
        API["TeamForge C++ Backend (Debian/Alpine container :18080)"]
        DB[("MySQL 8.0 Database (Container :3306)")]
        Volume[("Persistent Named Volume: db_data")]
    end
    Browser["User Browser"] -->|Port 80| Nginx
    Nginx -->|/api reverse proxy| API
    API -->|TCP internal network| DB
    DB --- Volume
```
- **Local Dev:** MSVC 18 on Windows + local MySQL 8.
- **Containerized Production:** Multi-stage `Dockerfile` with GCC/Clang on Linux + `docker-compose.yml` for unified single-command bootstrapping (`docker-compose up --build`).
