# TripSplit

**Don't Split Friends. Split Expenses.**

TripSplit is a group travel and shared-expense app: create a trip for your group, invite friends with a
4-letter code, log who paid what, and see exactly who owes whom, updated live on everyone's device.

Live site: https://sanvirgund1234.github.io/tripsplit-app/

## Features

- **Trips** – one organizer sets up the trip and group; friends join with a 4-letter code (organizer approval on by default) or a secure single-purpose invite link.
- **Expenses** – equal, custom and percentage splits, multiple payers, categories, notes, edit/delete with permissions, deleted-expense history, duplicate-submit protection.
- **Balances** – exact integer-cent math, simplified "who pays whom", per-expense paid-back status.
- **Payments** – Pay now / request payment / reminders / history. A debt only changes when the **person who received the money confirms it**.
- **Real time** – changes appear instantly for all members (Supabase Realtime + Row Level Security).
- **AI assistant** – natural-language expenses and questions; it only *proposes* changes that you confirm. (Needs an Anthropic API key, see SETUP.md.)
- **Notifications, analytics, admin dashboard, configurable plans.**

## Stack

React + TypeScript + Tailwind (Vite) on GitHub Pages · Supabase Postgres with RLS and `SECURITY DEFINER`
functions for every write · Supabase Edge Function for AI.

See **[SETUP.md](SETUP.md)** to configure the backend.
