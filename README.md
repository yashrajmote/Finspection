# Finspection: fire inspection log

A web app for phone, iPad and laptop that replaces the paper fire-inspection log book. It covers smoke alarms (common areas and in-suite), fire extinguishers (including the 13-month tag cycle), emergency lights and exit signs.

- **Log a whole round in one go.** Everything is ticked Pass by default; you only tap the exceptions.
- **Dashboard** shows what's overdue, due soon and done, plus alerts for extinguisher tags, smoke alarms near end-of-life, failed checks and old batteries.
- **Year view** shows devices × months, like the paper tag.
- **PDF and CSV reports** include full history and notes.
- **Assistant drawer**: type "did all the extinguishers today" and it prepares the entries. Nothing is saved until you tap Confirm.
- **Invite only.** Email + password confirmed with an emailed code, with optional Google sign-in. Every table is protected by Postgres Row Level Security.

Stack: React + TypeScript + Vite + Tailwind, Supabase (Postgres, Auth, Storage, Edge Functions), OpenAI (assistant only).

---

## Run it locally

Needs Node 22 and Docker Desktop (running).

```bash
nvm use                     # picks Node 22 (.nvmrc)
npm install                 # first time only
npx supabase start          # local database in Docker; prints the URL and publishable key
cp .env.example .env.local  # first time only: paste the publishable key
npm run dev                 # http://localhost:5173
```

Create an account with `test@example.test` (see `supabase/seed.sql`) and read the code at http://localhost:55324. `npx supabase db reset` restores the clean sample data (it erases what you entered locally), and `npx supabase stop` shuts the database down.

`npm run dev:live` runs the app against your hosted project instead, using `.env.live.local`. Local ports are 553xx (API 55321, Studio http://localhost:55323) so this can run beside other Supabase projects.

Tests:

```bash
npm test          # date/schedule logic
npm run test:db   # runs all migrations in an in-memory Postgres and checks the security rules
npm run build     # type-check + production build
```

## Go live

Step by step in [GO_LIVE.md](GO_LIVE.md): hosted database, code emails, GitHub, website hosting, keep-alive, auto-deploy, assistant and Google sign-in.

## Backups (free, automatic)

`.github/workflows/supabase-backup.yml` runs every night. It:

- dumps the database and, **only if something changed**, encrypts it (AES-256, your passphrase) into a separate private repo
- copies any new photos or certificates the same way

Setup:

1. Create a **private** GitHub repo, e.g. `finspection-backups` (empty, with a README).
2. Create a fine-grained GitHub token with **Contents: Read and write** on that repo only.
3. Generate a long passphrase and save it in your password manager. **Without it the backups cannot be opened.**
4. In *this* repo, go to Settings → Secrets and variables → Actions and add: `SUPABASE_DB_URL`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `BACKUP_PASSPHRASE`, `BACKUP_REPO`, `BACKUP_REPO_TOKEN` (details at the top of the workflow file).
5. Actions → *Nightly Supabase backup* → **Run workflow** once to test it.

**Restore** into a new, empty Supabase project:

```bash
./scripts/restore.sh backups/db/finspection-db-YYYY-MM-DD.tar.gz.gpg "postgresql://postgres:<password>@<host>:5432/postgres"
```

Test a restore into the local Supabase once, so you know it works before you need it. A second copy is always available from **Settings → Data & backup → Download full export**.

## How records are protected

- Only invited email addresses can create an account, and access starts only after the emailed code is entered.
- There is one kind of user. **Everyone invited can do everything**, including inviting and removing people, so only invite people you trust with that. You can't remove your own access.
- Logged inspections are **never deleted**. They can be amended or voided, with a reason. Who did a test and its pass/fail results can't be rewritten. Every change is written to an audit log.
- The OpenAI key lives only in the Edge Function. The assistant prepares entries, and you confirm them, so they are saved under your own login. Your messages, device labels, locations, dates and open failed-check titles are sent to OpenAI.

## Where things live

| Path | What |
|---|---|
| `supabase/migrations/` | Database schema, security rules, default inspection types |
| `supabase/functions/assistant/` | AI assistant (Edge Function) |
| `src/lib/schedule.ts` | Due/overdue, tag expiry, smoke alarm expiry logic |
| `src/features/dashboard/` | Dashboard, tag-cycle card |
| `src/features/inspections/` | Bulk logging, battery changes, year view |
| `src/features/devices/` | Device list, details, bulk add, CSV import |
| `src/features/reports/` | PDF and CSV reports |
| `src/features/assistant/` | Assistant drawer |
| `src/features/settings/` | Users, locations, inspection types, alerts, data export |
