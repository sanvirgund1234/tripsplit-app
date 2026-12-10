#!/usr/bin/env bash
# Combines all migrations into one file you can paste into the Supabase SQL Editor.
set -euo pipefail
cd "$(dirname "$0")/.."
{
  echo "-- TripSplit database setup. Generated from supabase/migrations by scripts/build-setup-sql.sh"
  echo "-- Paste this whole file into Supabase > SQL Editor > New query, then click Run. Run it once."
  for f in supabase/migrations/*.sql; do echo; echo "-- ===== $(basename "$f") ====="; cat "$f"; done
} > supabase/setup.sql
echo "Wrote supabase/setup.sql"
