#!/usr/bin/env bash
# Builds supabase/update-2026-12-12.sql: every migration added after the original setup.sql (0007 onward),
# in order, as one file to paste into the Supabase SQL Editor. Each migration is safe to run more than once.
set -euo pipefail
cd "$(dirname "$0")/.."
out=supabase/update-2026-12-12.sql
{
  echo "-- TripSplit update: places to stay, itinerary, packing list, polls, receipt photos, currency converter,"
  echo "-- payment app links, budget tracker, shared photo album, trip map, trip notes and expense comments."
  echo "-- For a database that already ran setup.sql. Paste into Supabase > SQL Editor > New query and click Run."
  echo "-- Includes the earlier 2026-12-11 update, so this is the only file you need. Safe to run more than once."
  for f in $(ls supabase/migrations/*.sql | sort); do
    n=$(basename "$f")
    [ "${n:0:8}" -ge 20261210 ] || continue   # 0001-0006 (2026-12-09) are already in setup.sql
    echo; echo "-- ===== $n ====="; cat "$f"
  done
} > "$out"
echo "Wrote $out"
