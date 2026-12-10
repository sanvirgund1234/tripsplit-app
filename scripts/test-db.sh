#!/usr/bin/env bash
# Applies the migrations to a throwaway local Postgres (with a minimal Supabase auth stub)
# and runs the permission / money tests. Usage: PGHOST=... PGPORT=... PGUSER=postgres ./scripts/test-db.sh
set -euo pipefail
cd "$(dirname "$0")/.."
P="psql -v ON_ERROR_STOP=1 -q"
$P -c "drop database if exists tripsplit_test" -c "create database tripsplit_test"
$P -d tripsplit_test -f supabase/tests/local_stub.sql
for f in supabase/migrations/*.sql; do
  case "$f" in *storage*) continue;; esac   # storage schema only exists on Supabase
  $P -d tripsplit_test -f "$f"
done
$P -d tripsplit_test -f supabase/tests/security_test.sql
echo "Database tests passed"
