# Finspection: fire inspection log

A web app for phone, iPad and laptop that replaces the paper fire-inspection log book. It covers smoke alarms (common areas and in-suite), fire extinguishers (including the 13-month tag cycle), emergency lights and exit signs.

- **Log a whole round in one go.** Everything is ticked Pass by default; you only tap the exceptions.
- **Dashboard** shows what's overdue, due soon and done, plus alerts for extinguisher tags, smoke alarms near end-of-life, failed checks and old batteries.
- **Year view** shows devices × months, like the paper tag.
- **PDF and CSV reports** include full history and notes.
- **Assistant drawer**: type "did all the extinguishers today" and it prepares the entries. Nothing is saved until you tap Confirm.
- **Google sign-in, invite only.** Every table is protected by Postgres Row Level Security.

Stack: React + TypeScript + Vite + Tailwind, Supabase (Postgres, Auth, Storage, Edge Functions), OpenAI (assistant only).

---

## 1. Run it locally

Needs Node 22 and Docker Desktop (running).

```bash
nvm use                     # picks Node 22 (.nvmrc)
npm install                 # first time only
npx supabase start          # local database in Docker; prints the URL and anon key
cp .env.example .env.local  # first time only: paste the anon key
npm run dev                 # http://localhost:5173
```

The sign-in screen shows **Sign in as test admin / test inspector** buttons. They exist only in the dev server against a local database, never in a deployed build. Sample devices come from `supabase/seed.sql`. `npx supabase db reset` restores the clean sample data, and `npx supabase stop` shuts the database down.

Local ports are 553xx (API 55321, Studio http://localhost:55323) so this can run beside other Supabase projects.

Tests:

```bash
npm test          # date/schedule logic
npm run test:db   # runs all migrations in an in-memory Postgres and checks the security rules
npm run build     # type-check + production build
```

## 2. Create the hosted project (Supabase Free plan)

1. Create a project at supabase.com (Free plan).
2. Link and push the database:
   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   ```
3. **Invite yourself as the first admin.** In the SQL editor run:
   ```sql
   insert into public.invites (email, role) values ('you@gmail.com', 'admin');
   ```
   This is needed **once**. Everyone else, including more admins, is invited from **Settings → Users** inside the app, where you can also change roles or remove access.
4. **Google sign-in:**
   - In Google Cloud Console, create an OAuth client (type: Web). Add the authorised redirect URI `https://<project-ref>.supabase.co/auth/v1/callback`.
   - In Supabase → Authentication → Providers, enable **Google** and paste the client ID and secret. **Disable Email.**
   - In Authentication → URL Configuration, set the Site URL to your app URL (for example `https://finspection.vercel.app`).
5. **Assistant** (optional):
   ```bash
   npx supabase secrets set OPENAI_API_KEY=sk-... ALLOWED_ORIGINS=https://your-app-url
   npx supabase secrets set OPENAI_MODEL=gpt-5-mini   # optional
   npx supabase functions deploy assistant
   ```

## 3. Deploy the website (Vercel or Netlify, free)

Import the repo. Build command `npm run build`, output folder `dist`. Set the environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the anon key is meant to be public; the database rules protect the data). The security headers are already configured in `vercel.json` and `public/_headers`.

On a phone or iPad, open the site and use **Share → Add to Home Screen** to get an app icon.

## 4. Backups (free, automatic)

`.github/workflows/supabase-backup.yml` runs every night. It:

- pings the project so the Free plan never pauses after 7 idle days
- dumps the database and, **only if something changed**, encrypts it (AES-256, your passphrase) into a separate private repo
- copies any new photos or certificates the same way

Setup:

1. Create a **private** GitHub repo, e.g. `finspection-backups` (empty, with a README).
2. Create a fine-grained GitHub token with **Contents: Read and write** on that repo only.
3. Generate a long passphrase and save it in your password manager. **Without it the backups cannot be opened.**
4. In *this* repo, go to Settings → Secrets and variables → Actions and add: `SUPABASE_DB_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY`, `BACKUP_PASSPHRASE`, `BACKUP_REPO`, `BACKUP_REPO_TOKEN` (details at the top of the workflow file).
5. Actions → *Nightly Supabase backup* → **Run workflow** once to test it.

**Restore** into a new, empty Supabase project:

```bash
./scripts/restore.sh backups/db/finspection-db-YYYY-MM-DD.tar.gz.gpg "postgresql://postgres:<password>@<host>:5432/postgres"
```

Test a restore into the local Supabase once, so you know it works before you need it. A second copy is always available from **Settings → Data & backup → Download full export**.

## How records are protected

- Only invited Google accounts can sign in. Removing someone's access takes effect immediately.
- Inspectors can log inspections and maintenance. Admins also manage devices, inspection types and users.
- Logged inspections are **never deleted**. Admins can amend them (a reason is required) or void them (also with a reason). Every change is written to an audit log.
- The OpenAI key lives only in the Edge Function. The assistant prepares entries, and you confirm them, so they are saved under your own login. Device labels and dates are the only data sent to OpenAI.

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
