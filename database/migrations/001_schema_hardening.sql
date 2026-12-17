USE teamforge_db;

ALTER TABLE users 
    MODIFY COLUMN email VARCHAR(255) NOT NULL,
    MODIFY COLUMN bio TEXT NULL,
    MODIFY COLUMN github_url VARCHAR(255) NULL,
    MODIFY COLUMN linkedin_url VARCHAR(255) NULL,
    MODIFY COLUMN exp_yrs INT NOT NULL DEFAULT 0;

SET @dbname = DATABASE();
SET @tablename = "users";
SET @keyname = "uq_users_email";
SET @sql = (
    SELECT IF(
        COUNT(*) > 0,
        "SELECT 'Unique constraint uq_users_email already exists' AS info;",
        "ALTER TABLE users ADD CONSTRAINT uq_users_email UNIQUE (email);"
    )
    FROM information_schema.statistics
    WHERE table_schema = @dbname
      AND table_name = @tablename
      AND index_name = @keyname
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @colname = "dsa_experience";
SET @sql = (
    SELECT IF(
        COUNT(*) > 0,
        "SELECT 'Column dsa_experience already exists' AS info;",
        "ALTER TABLE users ADD COLUMN dsa_experience ENUM('none', 'beginner', 'intermediate', 'advanced') NOT NULL DEFAULT 'none' AFTER exp_yrs;"
    )
    FROM information_schema.columns
    WHERE table_schema = @dbname
      AND table_name = @tablename
      AND column_name = @colname
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @app_table = "applications";
SET @score_col = "priority_score";
SET @sql = (
    SELECT IF(
        COUNT(*) > 0,
        "SELECT 'Column priority_score already exists' AS info;",
        "ALTER TABLE applications ADD COLUMN priority_score INT NOT NULL DEFAULT 0 AFTER message, ADD INDEX idx_applications_priority (status, priority_score);"
    )
    FROM information_schema.columns
    WHERE table_schema = @dbname
      AND table_name = @app_table
      AND column_name = @score_col
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS user_projects (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    title VARCHAR(150) NOT NULL,
    description TEXT,
    project_url VARCHAR(255),
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_user_projects_user
        FOREIGN KEY (user_id) REFERENCES users(user_id)
        ON DELETE CASCADE,
    INDEX idx_user_projects_user (user_id)
) ENGINE=InnoDB;
