-- TeamForge / Find My Team - MySQL 8 schema
-- Run:  mysql -u root -p < database/schema.sql
-- Re-running is safe: it DROPS and recreates the database (development only!).

DROP DATABASE IF EXISTS teamforge_db;
CREATE DATABASE teamforge_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE teamforge_db;

-- ---------------------------------------------------------------- users --
-- Reused from the original schema. Changes: + course, location, portfolio_url,
-- achievements, preferred_events, privacy flags; `status` -> `availability`;
-- `dsa_experience` -> `experience_level`.
CREATE TABLE users (
    user_id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name             VARCHAR(100)  NOT NULL,
    email            VARCHAR(255)  NOT NULL UNIQUE,
    password_hash    VARCHAR(255)  NOT NULL,          -- Werkzeug hash, never plain text
    role             ENUM('student','admin') NOT NULL DEFAULT 'student',
    course           VARCHAR(120)  NULL,
    location         VARCHAR(120)  NULL,
    bio              TEXT          NULL,
    github_url       VARCHAR(255)  NULL,
    linkedin_url     VARCHAR(255)  NULL,
    portfolio_url    VARCHAR(255)  NULL,
    experience_level ENUM('beginner','intermediate','advanced') NOT NULL DEFAULT 'beginner',
    exp_yrs          INT           NOT NULL DEFAULT 0,
    achievements     TEXT          NULL,
    preferred_events VARCHAR(255)  NULL,
    availability     ENUM('available','busy') NOT NULL DEFAULT 'available',
    is_discoverable  TINYINT(1)    NOT NULL DEFAULT 1,  -- privacy: appear in member search
    show_email       TINYINT(1)    NOT NULL DEFAULT 0,  -- privacy: show email on public profile
    created_at       TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at       TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- JWT logout support: a logged-out token's "jti" is stored until it would expire anyway.
CREATE TABLE token_blocklist (
    jti        VARCHAR(64) PRIMARY KEY,
    expires_at DATETIME    NOT NULL,
    INDEX idx_blocklist_expires (expires_at)
) ENGINE=InnoDB;

CREATE TABLE skills (
    id   BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(80) NOT NULL UNIQUE
) ENGINE=InnoDB;

CREATE TABLE user_skills (
    user_id     BIGINT UNSIGNED NOT NULL,
    skill_id    BIGINT UNSIGNED NOT NULL,
    proficiency ENUM('beginner','intermediate','advanced') NOT NULL DEFAULT 'beginner',
    PRIMARY KEY (user_id, skill_id),
    FOREIGN KEY (user_id)  REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (skill_id) REFERENCES skills(id)     ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE user_interests (
    user_id  BIGINT UNSIGNED NOT NULL,
    interest VARCHAR(80)     NOT NULL,
    PRIMARY KEY (user_id, interest),
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Portfolio / experience entries shown on the Profile tab.
CREATE TABLE user_projects (
    id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id     BIGINT UNSIGNED NOT NULL,
    title       VARCHAR(150) NOT NULL,
    description TEXT         NULL,
    project_url VARCHAR(255) NULL,
    created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    INDEX idx_user_projects_user (user_id)
) ENGINE=InnoDB;

-- One row per user. Missing row = all defaults (everything on).
CREATE TABLE notification_prefs (
    user_id       BIGINT UNSIGNED PRIMARY KEY,
    applications  TINYINT(1) NOT NULL DEFAULT 1,
    invitations   TINYINT(1) NOT NULL DEFAULT 1,
    tasks         TINYINT(1) NOT NULL DEFAULT 1,
    polls         TINYINT(1) NOT NULL DEFAULT 1,
    announcements TINYINT(1) NOT NULL DEFAULT 1,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------- teams --
-- Replaces the old `projects` table.
CREATE TABLE teams (
    id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(120) NOT NULL,
    event_type  ENUM('Hackathon','Project','Competition','Research') NOT NULL DEFAULT 'Project',
    event_name  VARCHAR(150) NULL,                 -- e.g. "Smart India Hackathon 2026"
    description TEXT         NOT NULL,
    capacity    INT UNSIGNED NOT NULL DEFAULT 4,
    is_recruiting TINYINT(1) NOT NULL DEFAULT 1,
    owner_id    BIGINT UNSIGNED NOT NULL,
    created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_team_capacity CHECK (capacity BETWEEN 1 AND 50),
    FOREIGN KEY (owner_id) REFERENCES users(user_id) ON DELETE RESTRICT,
    INDEX idx_teams_owner (owner_id),
    INDEX idx_teams_event_type (event_type)
) ENGINE=InnoDB;

-- Skills the team is looking for (shown as tags on team cards, used for matching).
CREATE TABLE team_skills (
    team_id  BIGINT UNSIGNED NOT NULL,
    skill_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (team_id, skill_id),
    FOREIGN KEY (team_id)  REFERENCES teams(id)  ON DELETE CASCADE,
    FOREIGN KEY (skill_id) REFERENCES skills(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- permission level = `role`; free-text label = `title` (e.g. "Frontend lead")
CREATE TABLE team_members (
    team_id   BIGINT UNSIGNED NOT NULL,
    user_id   BIGINT UNSIGNED NOT NULL,
    role      ENUM('owner','admin','member') NOT NULL DEFAULT 'member',
    title     VARCHAR(80) NULL,
    joined_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (team_id, user_id),
    FOREIGN KEY (team_id) REFERENCES teams(id)       ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(user_id)  ON DELETE CASCADE,
    INDEX idx_team_members_user (user_id)
) ENGINE=InnoDB;

-- Recruitment requirements: "we need 1 backend developer who knows Flask".
CREATE TABLE team_requirements (
    id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    team_id     BIGINT UNSIGNED NOT NULL,
    role_title  VARCHAR(100) NOT NULL,
    skills      VARCHAR(255) NULL,                 -- comma separated skill names
    slots       INT UNSIGNED NOT NULL DEFAULT 1,
    is_open     TINYINT(1)   NOT NULL DEFAULT 1,
    created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_req_slots CHECK (slots BETWEEN 1 AND 20),
    FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
    INDEX idx_requirements_team (team_id)
) ENGINE=InnoDB;

-- Urgent "need a teammate by <deadline>" posts shown in Discover > Urgent.
CREATE TABLE emergency_requests (
    id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    team_id     BIGINT UNSIGNED NOT NULL,
    created_by  BIGINT UNSIGNED NOT NULL,
    title       VARCHAR(150) NOT NULL,
    role_needed VARCHAR(100) NOT NULL,
    skills      VARCHAR(255) NULL,
    slots       INT UNSIGNED NOT NULL DEFAULT 1,
    description TEXT         NULL,
    deadline    DATETIME     NOT NULL,
    status      ENUM('open','filled','closed') NOT NULL DEFAULT 'open',
    created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (team_id)    REFERENCES teams(id)      ON DELETE CASCADE,
    FOREIGN KEY (created_by) REFERENCES users(user_id) ON DELETE CASCADE,
    INDEX idx_emergency_status_deadline (status, deadline)
) ENGINE=InnoDB;

-- ----------------------------------------- applications and invitations --
-- applicant -> team. UNIQUE(team_id,user_id): a re-application after a
-- rejection/withdrawal reuses and resets the same row.
CREATE TABLE applications (
    id           BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    team_id      BIGINT UNSIGNED NOT NULL,
    user_id      BIGINT UNSIGNED NOT NULL,
    requirement_id BIGINT UNSIGNED NULL,
    emergency_id   BIGINT UNSIGNED NULL,
    message      TEXT NULL,
    status       ENUM('pending','accepted','rejected','withdrawn') NOT NULL DEFAULT 'pending',
    decided_by   BIGINT UNSIGNED NULL,
    created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uq_application_team_user UNIQUE (team_id, user_id),
    FOREIGN KEY (team_id)        REFERENCES teams(id)              ON DELETE CASCADE,
    FOREIGN KEY (user_id)        REFERENCES users(user_id)         ON DELETE CASCADE,
    FOREIGN KEY (requirement_id) REFERENCES team_requirements(id)  ON DELETE SET NULL,
    FOREIGN KEY (emergency_id)   REFERENCES emergency_requests(id) ON DELETE SET NULL,
    FOREIGN KEY (decided_by)     REFERENCES users(user_id)         ON DELETE SET NULL,
    INDEX idx_applications_team_status (team_id, status),
    INDEX idx_applications_user (user_id)
) ENGINE=InnoDB;

-- team -> candidate
CREATE TABLE invitations (
    id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    team_id     BIGINT UNSIGNED NOT NULL,
    user_id     BIGINT UNSIGNED NOT NULL,          -- the invitee
    invited_by  BIGINT UNSIGNED NOT NULL,
    requirement_id BIGINT UNSIGNED NULL,
    message     TEXT NULL,
    status      ENUM('pending','accepted','declined','revoked') NOT NULL DEFAULT 'pending',
    created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uq_invitation_team_user UNIQUE (team_id, user_id),
    FOREIGN KEY (team_id)        REFERENCES teams(id)             ON DELETE CASCADE,
    FOREIGN KEY (user_id)        REFERENCES users(user_id)        ON DELETE CASCADE,
    FOREIGN KEY (invited_by)     REFERENCES users(user_id)        ON DELETE CASCADE,
    FOREIGN KEY (requirement_id) REFERENCES team_requirements(id) ON DELETE SET NULL,
    INDEX idx_invitations_user_status (user_id, status)
) ENGINE=InnoDB;

-- ------------------------------------------------------- collaboration --
CREATE TABLE tasks (
    id           BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    team_id      BIGINT UNSIGNED NOT NULL,
    title        VARCHAR(200) NOT NULL,
    description  TEXT NULL,
    assignee_id  BIGINT UNSIGNED NULL,
    created_by   BIGINT UNSIGNED NOT NULL,
    priority     ENUM('low','medium','high') NOT NULL DEFAULT 'medium',
    status       ENUM('todo','in_progress','done') NOT NULL DEFAULT 'todo',
    due_date     DATE NULL,
    completed_at DATETIME NULL,
    created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (team_id)     REFERENCES teams(id)      ON DELETE CASCADE,
    FOREIGN KEY (assignee_id) REFERENCES users(user_id) ON DELETE SET NULL,
    FOREIGN KEY (created_by)  REFERENCES users(user_id) ON DELETE CASCADE,
    INDEX idx_tasks_team_status (team_id, status),
    INDEX idx_tasks_assignee (assignee_id)
) ENGINE=InnoDB;

CREATE TABLE polls (
    id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    team_id    BIGINT UNSIGNED NOT NULL,
    question   VARCHAR(255) NOT NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    status     ENUM('open','closed') NOT NULL DEFAULT 'open',
    closes_at  DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (team_id)    REFERENCES teams(id)      ON DELETE CASCADE,
    FOREIGN KEY (created_by) REFERENCES users(user_id) ON DELETE CASCADE,
    INDEX idx_polls_team (team_id, status)
) ENGINE=InnoDB;

CREATE TABLE poll_options (
    id      BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    poll_id BIGINT UNSIGNED NOT NULL,
    label   VARCHAR(150) NOT NULL,
    FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- PRIMARY KEY (poll_id, user_id) = one vote per member per poll (changing a vote updates the row)
CREATE TABLE poll_votes (
    poll_id   BIGINT UNSIGNED NOT NULL,
    user_id   BIGINT UNSIGNED NOT NULL,
    option_id BIGINT UNSIGNED NOT NULL,
    voted_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (poll_id, user_id),
    FOREIGN KEY (poll_id)   REFERENCES polls(id)         ON DELETE CASCADE,
    FOREIGN KEY (user_id)   REFERENCES users(user_id)    ON DELETE CASCADE,
    FOREIGN KEY (option_id) REFERENCES poll_options(id)  ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE announcements (
    id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    team_id    BIGINT UNSIGNED NOT NULL,
    author_id  BIGINT UNSIGNED NOT NULL,
    title      VARCHAR(200) NOT NULL,
    body       TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (team_id)   REFERENCES teams(id)      ON DELETE CASCADE,
    FOREIGN KEY (author_id) REFERENCES users(user_id) ON DELETE CASCADE,
    INDEX idx_announcements_team (team_id, created_at)
) ENGINE=InnoDB;

-- Append-only team history. `action` examples: member_joined, task_created, poll_created ...
CREATE TABLE activity_log (
    id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    team_id    BIGINT UNSIGNED NOT NULL,
    user_id    BIGINT UNSIGNED NULL,
    action     VARCHAR(50)  NOT NULL,
    detail     VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (team_id) REFERENCES teams(id)      ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE SET NULL,
    INDEX idx_activity_team_time (team_id, created_at)
) ENGINE=InnoDB;

-- ------------------------------------------------------- notifications --
-- `type` is one of: application, invitation, task, poll, announcement, team, system
-- (the same keys as notification_prefs). `team_id` + `link_tab` let the UI deep-link.
CREATE TABLE notifications (
    id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id    BIGINT UNSIGNED NOT NULL,
    type       VARCHAR(30)  NOT NULL,
    title      VARCHAR(200) NOT NULL,
    body       VARCHAR(500) NULL,
    team_id    BIGINT UNSIGNED NULL,
    link_tab   VARCHAR(30)  NULL,                  -- discover | my-teams | workspace | profile
    is_read    TINYINT(1)   NOT NULL DEFAULT 0,
    created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (team_id) REFERENCES teams(id)      ON DELETE SET NULL,
    INDEX idx_notifications_user (user_id, is_read, created_at)
) ENGINE=InnoDB;
