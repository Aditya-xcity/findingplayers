# TeamForge — Academic Demonstration Guide

This guide provides a step-by-step walkthrough for demonstrating TeamForge to professors and evaluators, highlighting dynamic database transactions, the deterministic matching engine, and operating systems algorithm demonstrations.

---

## 1. Prerequisites & Starting the Platform

### A. Environment Configuration
Ensure MySQL 8.0 is running and the database password environment variable is set:

```powershell
# In PowerShell:
$env:TEAMFORGE_DB_PASSWORD = "your_mysql_password"
```

### B. Launching the C++ Backend (Crow Framework)
```powershell
# From the repository root:
.\backend-cpp\build-msvc\Debug\teamforge.exe
```
*The backend starts on `http://127.0.0.1:18080`.*

### C. Launching the React Frontend
```powershell
# In a separate terminal:
cd frontend
npm run dev
```
*The frontend opens at `http://localhost:5173`.*

---

## 2. Guided 5-Minute Professor Demonstration Script

### Act 1: Student Registration & Profile Configuration
1. Navigate to `http://localhost:5173/register`.
2. Register a new student account:
   - **Full Name:** `Vikram Patel`
   - **University Email:** `vikram.patel@university.edu`
   - **Password:** `TestPassword123`
   - **DSA Experience:** `Advanced`
   - **Years Experience:** `2`
3. Notice automatic redirection to the dashboard upon successful registration with PBKDF2 cryptographic hashing.
4. Click on **Profile** in the navbar:
   - Click **Edit Profile**.
   - Set Availability to: `Available for Teams`.
   - In Technical Skills, enter: `C++, Multithreading, Linux, Distributed Systems`.
   - Click **Save Changes**. The skills appear immediately as badges on the profile.

---

### Act 2: Project Creation & ACID Transactional Ownership
1. In the navigation bar, click **Create Project**.
2. Fill in the project creation form:
   - **Title:** `Distributed Fault-Tolerant Raft Node`
   - **Domain:** `Systems & OS`
   - **Capacity (Max Members):** `3`
   - **Required Skills:** `C++, Multithreading, Distributed Systems`
   - **Description:** `Designing a fault-tolerant consensus engine implementing the Raft protocol in modern C++20 with deterministic state replication.`
3. Click **Publish Project**.
4. The system starts an ACID transaction:
   - Inserts the project record into `projects`.
   - Automatically enrolls the creator as the project lead (`owner`) in `team_members`.
   - Links the required tech stack in `project_skills`.
   - Commits the transaction atomically.
5. You are redirected to the Project Details page showing **1 / 3 Spots** occupied by Vikram Patel (Lead).

---

### Act 3: Candidate Application & Deterministic Match Scoring
1. Open an Incognito window or click **Logout** and register a second student account:
   - **Full Name:** `Neha Sharma`
   - **University Email:** `neha.sharma@university.edu`
   - **Password:** `TestPassword123`
   - **DSA Level:** `Intermediate`
   - **Experience:** `2 Years`
2. Update Neha's profile with skills: `C++, React, Docker`.
3. Go to **Explore Projects**, select the **Systems** domain filter, and locate `Distributed Fault-Tolerant Raft Node`.
4. Click on the project to view details.
5. Click **Apply to Join Team**:
   - Enter pitch message: *"I have solid experience with C++ systems programming and would love to contribute to the state replication engine."*
   - Click **Submit Application**.
6. The C++ backend evaluates candidate compatibility using the deterministic formula:
   $$\text{Compatibility Score} = 0.50 \times \text{Skill Overlap} + 0.30 \times \text{Experience} + 0.20 \times \text{DSA Proficiency}$$
   The score is stored in the database.

---

### Act 4: Application Review, Aging, and Concurrency-Safe Acceptance
1. Switch back to Vikram's account (the project creator) and click **My Projects**.
2. Notice the incoming application card under `Distributed Fault-Tolerant Raft Node`:
   - Applicant name: `Neha Sharma`
   - Compatibility Match score (e.g. `78% Match`)
   - Aged Priority Score with dynamic aging indicator:
     $$\text{Effective Priority} = \text{Match Score} + (\text{Hours Pending} \times 0.45)$$
   - Active 72-hour lease countdown clock preventing indefinite queue lockups.
3. Click **Accept**:
   - The backend runs `SELECT ... FOR UPDATE` with pessimistic locking.
   - Verifies available capacity.
   - Inserts Neha into `team_members`.
   - Capacity updates dynamically to **2 / 3 Spots**.
4. Click **View Project Page** to show both Vikram (Lead) and Neha in the verified team roster.

---

### Act 5: Operating Systems & Concurrency Demonstration
1. In the top navigation bar, click **OS Engine**.
2. **Tab 1: CPU Scheduling Simulation**:
   - Click between **FCFS**, **Priority with Aging**, and **Round Robin (Quantum = 2)**.
   - Observe the interactive Gantt chart and live process metrics table.
   - Click the **Data: Live Applications (DB)** toggle button to feed real pending database applications into the C++ CPU scheduling algorithm!
3. **Tab 2: Wait-For Graph (WFG) Deadlock Detection**:
   - Observe the directed dependency graph representing student multi-team reservation requests.
   - Shows detected circular wait cycle (`T1 -> T2 -> T3 -> T1`) and optimal victim selection for aborted transaction rollback.
4. **Tab 3: Production Database Concurrency**:
   - Explains the MySQL InnoDB row-level locking implementation preventing double-booking during concurrent application acceptance.
5. **Tab 4: Real-Life OS Systems Mapping**:
   - Shows how CPU process scheduling principles directly solve human coordination problems in university team formation.

---

## 3. Demo Cleanup Script (Optional)

To reset demo users and projects after presenting:

```sql
USE teamforge_db;

-- Remove test applications created during the demo
DELETE FROM applications WHERE user_id IN (
    SELECT user_id FROM users WHERE email IN ('vikram.patel@university.edu', 'neha.sharma@university.edu')
);

-- Remove team members created during the demo
DELETE FROM team_members WHERE user_id IN (
    SELECT user_id FROM users WHERE email IN ('vikram.patel@university.edu', 'neha.sharma@university.edu')
);

-- Remove projects created during the demo
DELETE FROM projects WHERE created_by IN (
    SELECT user_id FROM users WHERE email IN ('vikram.patel@university.edu')
);

-- Remove demo users
DELETE FROM users WHERE email IN ('vikram.patel@university.edu', 'neha.sharma@university.edu');
```
