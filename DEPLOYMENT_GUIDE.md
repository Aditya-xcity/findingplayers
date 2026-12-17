# Deploy TeamForge — Vercel + Supabase

## Architecture

The browser receives the Vite/React site from Vercel and connects directly to the hosted Supabase APIs using a public publishable key and the student's Auth session. Database RLS and explicitly authorized database functions enforce data access. The account-deletion Edge Function runs on Supabase, not in the browser or on Vercel.

## Prerequisites

- A working Supabase project with migrations applied. Follow `SUPABASE_SETUP.md`.
- Development tests completed using ordinary authenticated and unauthenticated accounts.
- Repository branch containing the integration (do not merge until review and permission).
- A Vercel account authorized to import the TeamForge GitHub repository.

## Vercel settings

1. In Vercel select **Add New → Project** and import the authorized TeamForge GitHub repository.
2. Set Root Directory to `frontend`.
3. Set Framework Preset to **Vite** and Node.js version to **22.x** (or a compatible newer version).
4. Build Command: `npm run build`. Install Command: `npm ci` (or Vercel's automatic installer using the lockfile). Output Directory: `dist`.
5. Under Environment Variables, set these values for the intended environment:

   | Variable | Value |
   |---|---|
   | `VITE_SUPABASE_URL` | Supabase project URL |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key (legacy anon key accepted via `VITE_SUPABASE_ANON_KEY`) |

   Never set a database password, service-role/secret key or management token in any `VITE_` variable. Preview deployments should ideally use a distinct development Supabase project, not live production data.

6. Deploy a preview from `migrate/teamforge-supabase` (or `main` once the lead has merged it) before any production promotion. The committed `frontend/vercel.json` serves the SPA on direct client-route navigation, including Auth callbacks.
7. After Vercel supplies the deployment origin, configure Supabase Authentication → URL Configuration with the exact production Site URL and allowed `/login` and `/reset-password` URLs. Register preview callback URLs separately for verification tests.
8. Link the relevant Supabase project and deploy the server-side function (from repo root):

   ```bash
   supabase functions deploy delete-account --use-api
   ```

9. After production configuration, redeploy if environment variables changed (Vite embeds public configuration at build time).

## Smoke test before production promotion

Use a disposable development project. Verify real email confirmation and reset links, direct page navigation/reload, protected routes, two-account team invitation and application workflow, tasks and polls, notifications, profile photo permissions, and account deletion on a disposable account. Verify that an unrelated account cannot see private collaboration data, view another account's unread notifications, modify another profile, vote in private/non-member teams, bypass capacity, or become a leader without authorization. Review logs and browser console.

Local build:

```bash
cd frontend
npm ci
npm run build
```

This proves compilation, not successful hosted authentication or database policy behavior. Only mark live tests passed after executing them against the intended project.

## Rollback and data safety

Vercel application rollback switches static assets, not database schema. Keep migrations and application release in sync; a rollback to the old Flask client will not automatically work with Supabase. Do not reset or remove a live project to roll back. Back up and plan forward-compatible database fixes with the project owner.

The original repository's MySQL schema and backend are retained for reference. Production data migration, DNS setup, Supabase project creation, secret configuration, Vercel deployment, and final merge require authorized access and are not implicit in a code-only change.

Official references: [Deploying Vite to Vercel](https://vercel.com/docs/frameworks/frontend/vite), [Supabase Edge Function deployment](https://supabase.com/docs/guides/functions/deploy).

## Live smoke script

`frontend/tests/live-smoke.mjs` reads the URL and publishable key from `frontend/.env.local` and never prints them. Default run (`node tests/live-smoke.mjs`) is read-only: auth health, anonymous table probes, and a check that anonymous RPC calls are rejected. `LIVE_WRITE=1` additionally registers one `tf-smoke+<timestamp>@example.com` account, signs in, edits its profile and creates a team, then prints ids for manual cleanup (the browser key cannot delete them). Use write mode only with the project owner's approval.
