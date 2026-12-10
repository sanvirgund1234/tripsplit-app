# TripSplit setup guide

TripSplit is a static React site (hosted on GitHub Pages) backed by Supabase (database, security rules,
real-time sync, auth and server functions). No secret keys live in the website code.

## 1. Create the database (one time, ~2 minutes)

1. Open your Supabase project → **SQL Editor** → **New query**.
2. Open [`supabase/setup.sql`](supabase/setup.sql) in this repo, copy **the whole file**, paste it, click **Run**.
   It should finish with "Success. No rows returned".

## 2. Turn on guest sessions (required)

People can create and join trips without registering. That uses Supabase anonymous sign-ins:

- **Authentication → Sign In / Providers → Allow anonymous sign-ins → ON**, then Save.
- Recommended against abuse: **Authentication → Attack Protection → enable CAPTCHA** (hCaptcha or Turnstile) later.

## 3. Tell Supabase where the site lives

**Authentication → URL Configuration**

- **Site URL:** `https://tripsplitapp.github.io/`
- **Redirect URLs:** add `https://tripsplitapp.github.io/**`

(Used by email confirmation and sign-in links.)

## 4. Make yourself the administrator

1. **Authentication → Users → Add user → Create new user**: your email + a strong password, tick "Auto confirm".
2. SQL Editor, run (with your email):

```sql
insert into public.admin_accounts (user_id)
select id from auth.users where email = 'YOUR-EMAIL@example.com';
```

3. Sign in at `/admin/login`. Admin rights are checked by the database on every action, so nobody can
   grant themselves access from the browser.

## 5. Website keys (already done)

The public Supabase URL and publishable key are in `.env.production`. They are meant to be public;
your data is protected by Row Level Security, not by hiding this key. **Never** put the `service_role`
or `secret` key in this repo.

## 6. AI assistant (optional, later)

The assistant runs as a Supabase Edge Function so the AI key stays on the server.

Keys needed:

| Secret | Where to get it |
|---|---|
| `ANTHROPIC_API_KEY` | console.anthropic.com → API Keys |
| `ANTHROPIC_MODEL` (optional) | defaults to `claude-opus-5-5` |

Deploy with the Supabase CLI (from this repo folder):

```bash
npx supabase login
npx supabase link --project-ref lcqshknkxzuiwvqiltml
npx supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
npx supabase functions deploy assistant
```

Until this is done, the AI Assistant page shows a clear "not connected" message instead of fake answers.

## Database updates

If you already ran `setup.sql`, run only the new update files below, once each, in Supabase > SQL Editor > New query:

- `supabase/migrations/20261210000007_stay_ideas.sql` lets members share hotels and resorts with a trip, add the price they found, and like them. Until it runs, Find Stays still works, but "Share to trip" shows a message.

## What is intentionally not connected

| Feature | Status | What it needs |
|---|---|---|
| Card / Apple Pay / Google Pay payments | Not connected (no Stripe account) | A payment provider account (e.g. Stripe Connect). Today members pay each other outside the app and the **recipient confirms** the payment in TripSplit. |
| Paid subscriptions checkout | Not connected | Same payment provider. Plans and features are already configurable in Admin → Plans, and admins can grant Premium in Admin → Users. |
| Email / push notifications | In-app only | An email provider (e.g. Resend) or push service. In-app notifications are real-time. |
| Hotels, restaurants, AI itinerary | Not connected | A hotel booking API (Booking.com Demand, Expedia Rapid, Amadeus), a places API (Google Places, Yelp). The Plan tab says so and links to real search sites; it never shows invented inventory. |

## Running locally

```bash
npm install
cp .env.example .env.local   # fill in URL + publishable key
npm run dev
npm test                     # money math unit tests
./scripts/test-db.sh         # database permission tests (needs a local Postgres; see script)
```

## Backups

Supabase takes daily backups on paid plans (Database → Backups). On the free plan, export regularly with
`npx supabase db dump -f backup.sql` (after `supabase link`).
