# Configure TeamForge with Supabase

TeamForge now uses Supabase Auth, PostgreSQL, Storage and Realtime through its existing React interface. The legacy Flask/MySQL service is retained in the repository but is not required by the Supabase frontend.

## 1. Create an isolated project

1. Go to [Supabase Dashboard](https://supabase.com/dashboard) and sign in.
2. Create a new project, initially for development/testing. Use a distinct project name, choose a nearby region, and save the database password in a password manager.
3. Do not connect a live production project, reset an existing database, or add demo data to production.
4. Find your **Project URL** and **publishable API key** (or legacy anon key) in the project Connect/API settings. Treat passwords, secret/service-role keys and tokens as server-only secrets.

## 2. Apply the database migrations

Choose **one** approach, not both.

### Option A — Supabase Dashboard (no local Docker needed)

1. Open your new project's SQL Editor.
2. Open `supabase/setup.sql` from this repository; copy the whole file and execute it against the new project.
3. Confirm all 20 application tables in Table Editor and RLS in the policies view. Check that the `profile-pictures` bucket exists and is private.
4. If an error occurs, stop and read the SQL error. The consolidated setup runs in a single transaction; if the SQL Editor reports a failure, verify the schema state before retrying. Do not repeatedly run a failed setup against the same database, and never fix an error by dropping existing data.

### Option B — Supabase CLI (versioned migration tracking)

Install a current release of the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started). From the **repository root**:

```bash
supabase login
supabase link --project-ref YOUR_DEVELOPMENT_PROJECT_REF
supabase db push
```

Review the project reference and migration list before approval. Match the local PostgreSQL major version in `supabase/config.toml` to the remote version (run `SHOW server_version;` in the dashboard). The scripts create an application schema; they do not delete an existing database. A fresh project is expected. SQL Editor execution doesn't populate CLI migration history; if SQL was applied in the dashboard, don't run `db push` blindly afterward. Compare actual schema and tracked migration state before any migration repair.

## 3. Authentication configuration

In Authentication settings:

- Enable Email authentication and signups.
- Set the minimum password length to 8 or higher. Keep email verification enabled.
- Under URL Configuration, set **Site URL** to the intended app origin.
- Add the exact allowed redirect URLs (local examples):
  - `http://localhost:5173/login`
  - `http://localhost:5173/reset-password`
  - `http://127.0.0.1:5173/login`
  - `http://127.0.0.1:5173/reset-password`
- Add the equivalent `/login` and `/reset-password` URLs on your actual Vercel domain once deployed.

Avoid broad production redirect wildcards. The sign-up confirmation and recovery flows use these links; test using a real email address you own. Supabase's default email sending may have restrictions/rate limits; configure a trusted custom SMTP service for real users using the provider's instructions.

## 4. Run the React frontend

Install **Node.js 22 or newer** (required by the Supabase SDK). From the repository root:

```bash
cd frontend
npm ci
```

Copy `frontend/.env.example` to `frontend/.env.local`. Fill in **only** public values:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
```

The older variable `VITE_SUPABASE_ANON_KEY` is also accepted for legacy anon keys. Do not put a service-role/secret key or database password in a `VITE_` variable: Vite bundles these into public browser assets.

```bash
npm run dev
```

Open the URL printed by Vite, usually `http://localhost:5173`. Register, confirm your email if prompted, then log in. Your profile is created automatically by the auth trigger.

## 5. Deploy the account-deletion Edge Function

The existing account-deletion UI calls `delete-account`. This operation cannot be performed safely from an ordinary browser database client; the function verifies the calling user and current password, and performs the privileged account deletion server-side. Deploy separately after linking the intended project:

```bash
supabase functions deploy delete-account --use-api
```

Do not expose the function's server credentials to Vercel frontend variables. Verify the deployed function's authentication configuration and use a disposable test account to test deletion. The frontend's remaining Supabase features don't require this function.

## 6. Optional: local development stack

Install Docker and Supabase CLI. From repository root:

```bash
supabase start
supabase status
```

The included `supabase/config.toml` provides local settings. Migrations initialize the local stack. Use the URL and publishable/anon key shown by `supabase status` in the frontend env file. Studio and the local email inbox are normally at `http://localhost:54323` and `http://localhost:54324` respectively.

For local Edge Function testing, from the root:

```bash
supabase functions serve delete-account
```

No production data is imported. Never use a DB reset command on a remote project.

## 7. Optional: fictional development fixtures

The fixture generator is **not** part of migrations, startup or deployment. It creates 30 fictional Auth users, 10 sample teams, 25 skills (reusing existing names), sample tasks/polls, recruitment, notifications and profile content. Keep it confined to a disposable test project, with no real user accounts.

After applying migrations and installing frontend dependencies, set these **server-side terminal** variables (not in the frontend env file):

- `SUPABASE_URL`: local or explicitly chosen hosted development project URL.
- `TEAMFORGE_DEV_TARGET`: exact same origin (manual safety confirmation).
- `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_SECRET_KEY`: server-only key for that specific disposable project.
- `TEAMFORGE_DEV_PASSWORD`: development-only password, at least 16 characters with letters and digits.

The script checks the target confirmation, rejects `NODE_ENV=production` and requires an explicit CLI flag. These guardrails cannot identify whether a real remote project is production; the operator must select the correct project.

```bash
cd frontend
node scripts/seed-dev.mjs --confirm-dev-seed
```

It reports a generated test email address; use the developer password set in your terminal. The script refuses a fixture already present and never deletes existing data. If a partial failure occurs, inspect the isolated test project before retrying. Do not run this against production or pass privileged keys to an assistant, GitHub, screenshots, or Vercel client settings.

## Troubleshooting

| Symptom | What to verify |
|---|---|
| Configuration error at login | Env variables are inside `frontend/.env.local`; restart Vite after changing them |
| Unable to create user/profile | Correct project URL, Email signups enabled, auth profile trigger applied; inspect Auth and Postgres logs |
| Email link redirects incorrectly | Site URL and exact login/reset URLs match the frontend origin |
| Permission denied or no rows returned | RLS policy/grant, login session, team role; do not enable unrestricted access |
| Storage upload fails | Private bucket exists, approved image format/size, own user-ID path and storage policy |
| Realtime notifications don't update | `notifications` included in Realtime publication; active session/network; refresh/polling fallback |
| Account deletion fails | Deploy Edge Function; verify caller auth, password and no owned teams |
| Existing MySQL data missing | This deployment creates a new PostgreSQL schema, not a MySQL data transfer |

Official references: [CLI configuration](https://supabase.com/docs/guides/local-development/cli/config), [Edge Function deployment](https://supabase.com/docs/guides/functions/deploy), [Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls).
