# Going live

Follow these in order. Type passwords and keys only into the services' own pages (or your password manager). Don't paste them into a chat, a commit or an email.

Menu names in these dashboards change from time to time, so one may read slightly differently.

## What you need

| Account | Used for | Cost |
|---|---|---|
| Supabase | Database, sign-in, photo storage, assistant function | Free plan |
| A Gmail account | Sending the verification codes | Free |
| GitHub | Storing the code, keep-alive, auto-deploy, backups | Free |
| Cloudflare | Hosting the website | Free |
| OpenAI (optional) | The chat assistant | Pay per use |
| Google Cloud (optional) | "Sign in with Google" button | Free |

## 0. Try it on your Mac first (sample data)

Open Docker Desktop, then:

```bash
cd ~/Desktop/personal_dev/Finspection
nvm use
npm install
npx supabase start
npm run dev
```

Open http://localhost:5173, choose **Create your account**, and use `test@example.test` (see `supabase/seed.sql`). Nothing is really emailed: read the code at http://localhost:55324.

First time on a new computer: copy `.env.example` to `.env.local` and paste in the publishable key that `npx supabase start` prints.

When you're done: `npx supabase stop`.

## 1. Create the real database

1. Sign up at [supabase.com](https://supabase.com) and choose **New project** (Free plan).
2. Pick a strong **database password** and save it in your password manager.
3. Choose the region closest to the building.
4. Note the **project ref**: the code in the address bar, `supabase.com/dashboard/project/<ref>`.

Send the tables and security rules to it:

```bash
cd ~/Desktop/personal_dev/Finspection
nvm use
npx supabase login
npx supabase link --project-ref <ref>
npx supabase db push
```

Sample data is **not** sent. The real database starts with the six inspection types and nothing else.

## 2. Set up the emails (required)

Supabase's built-in sender only emails members of your own Supabase team, and new Free projects can't edit its templates. So codes need your own mail server. Gmail works:

1. Use a Gmail account for the app (a separate one is tidier). Turn on **2-Step Verification**.
2. Create an app password at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).
3. Supabase → **Authentication → Emails → SMTP Settings** → turn on custom SMTP:

   | Field | Value |
   |---|---|
   | Host | `smtp.gmail.com` |
   | Port | `465` |
   | Username | the full Gmail address |
   | Password | the app password |
   | Sender email | the same Gmail address |
   | Sender name | `Finspection` |

4. **Authentication → Emails → Templates**:
   - **Confirm signup**: subject `Your Finspection verification code`, body = the contents of `supabase/templates/confirmation.html`
   - **Reset password**: subject `Your Finspection password reset code`, body = the contents of `supabase/templates/recovery.html`

   The `{{ .Token }}` part is what puts the code in the email.
5. **Authentication → Sign In / Providers → Email**:
   - **Confirm email**: ON
   - Minimum password length: `8`
   - Email OTP length: `6`

Keep "Confirm email" on. Turning it off lets anyone who knows an invited address claim it without access to that inbox.

## 3. Invite yourself

Supabase → **SQL Editor**, with your own address in lower case:

```sql
insert into public.invites (email) values ('you@example.com');
```

You only do this once. Invite everyone else inside the app: **Settings → Users**.

## 4. Use the real database from your Mac

From Supabase, copy the **Project URL** and the **publishable key** (Project Settings → API Keys). Create a file named `.env.live.local` in the project folder:

```
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

Then:

```bash
npm run dev:live
```

Create your account with the address from step 3 and enter the emailed code. The orange **Test data** label is gone when you're on the real database.

| Command | Database | Docker needed |
|---|---|---|
| `npm run dev` | sample data on your Mac | yes |
| `npm run dev:live` | your real project | no |

## 5. Put the code on GitHub

Create an empty **private** repository named `finspection` on github.com (no README), then:

```bash
git add -A
git commit -m "Finspection"
git remote add origin https://github.com/<your-name>/finspection.git
git push -u origin main
```

GitHub will ask you to sign in the first time.

## 6. Put the website online (Cloudflare Pages)

1. [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages → Create application** → at the bottom, **Get started** (Pages) → **Import an existing Git repository**.
2. Connect GitHub and pick `finspection`.
3. Build command `npm run build`, output directory `dist`.
4. Environment variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
   - `NODE_VERSION` = `22`
5. **Save and Deploy**. You get an address like `https://finspection.pages.dev`.
6. Back in Supabase → **Authentication → URL Configuration**, set **Site URL** to that address.

Every push to `main` now updates the site. On a phone or iPad, open it and use **Share → Add to Home Screen**.

Why not Vercel: its free plan is for non-commercial use, and this is property-management work.

## 7. Keep-alive and auto-deploy (GitHub secrets)

In the GitHub repository: **Settings → Secrets and variables → Actions → New repository secret**.

| Secret | Where to find it | Used by |
|---|---|---|
| `SUPABASE_URL` | Project URL | keep-alive, backups |
| `SUPABASE_PUBLISHABLE_KEY` | Project Settings → API Keys | keep-alive |
| `SUPABASE_ACCESS_TOKEN` | Your Supabase account → Access Tokens | auto-deploy |
| `SUPABASE_DB_PASSWORD` | the password from step 1 | auto-deploy |
| `SUPABASE_PROJECT_ID` | the project ref | auto-deploy |

Then open the **Actions** tab, run **Keep Supabase awake** once with **Run workflow**, and check it turns green.

| Workflow | When | What it does |
|---|---|---|
| Keep Supabase awake | three times a day | reads from the database so the Free project isn't paused |
| CI and deploy | every push | tests and builds; on `main`, applies new database changes and deploys the assistant |
| Nightly Supabase backup | daily | encrypted backup to a second private repo (step 10) |

Supabase doesn't publish exactly how much activity prevents pausing. If you get a warning email, open the project's dashboard.

## 8. The assistant (optional)

1. At [platform.openai.com](https://platform.openai.com), add a small amount of credit, set a monthly budget limit, and create an **API key**.
2. Supabase → **Edge Functions → Secrets**, add:
   - `OPENAI_API_KEY` = your key
   - `ALLOWED_ORIGINS` = `https://finspection.pages.dev,http://localhost:5173` (use your real address)
3. Deploy it once (later pushes do this for you):

```bash
npx supabase functions deploy assistant
```

It uses the `gpt-6-luna` model. Set an `OPENAI_MODEL` secret to use another GPT-5.x or GPT-6 model.

## 9. "Sign in with Google" (optional)

The emailed code works without this. To add the button:

1. [console.cloud.google.com](https://console.cloud.google.com): create a project, set up the consent screen, then create an **OAuth client ID** (type: Web application).
2. Authorised redirect URI: `https://<ref>.supabase.co/auth/v1/callback`
3. Supabase → **Authentication → Sign In / Providers → Google**: paste the client ID and secret.
4. Supabase → **URL Configuration → Redirect URLs**: add your site address and `http://localhost:5173`.

The button appears by itself. Invitations still apply.

## 10. Backups (do this before you rely on the app)

The Free plan has no backups of its own. Follow "Backups" in `README.md`, then test one restore.

## Final check

- [ ] An email that was not invited is refused
- [ ] A new account receives its code within a minute (check spam)
- [ ] Log a test round, then void it in History
- [ ] Export a PDF
- [ ] "Keep Supabase awake" has a green run
- [ ] The backup workflow has run and a restore has been tried
