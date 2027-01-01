#!/usr/bin/env bash
# Restore a Finspection database backup into a Supabase project.
#
#   ./scripts/restore.sh path/to/finspection-db-YYYY-MM-DD.tar.gz.gpg "postgresql://postgres:...@...:5432/postgres"
#
# Restore into a NEW, EMPTY Supabase project (or a local one from `npx supabase start`).
# You will be asked for the backup passphrase. Requires: gpg, psql.
set -euo pipefail

ARCHIVE="${1:?backup .tar.gz.gpg file}"
DB_URL="${2:?target database URL}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

gpg --decrypt "$ARCHIVE" | tar -xzf - -C "$WORK"
ls "$WORK"

# Same steps as Supabase's own "migrating between projects" guide.
psql "$DB_URL" --single-transaction --variable ON_ERROR_STOP=1 \
  --file "$WORK/roles.sql" \
  --file "$WORK/schema.sql" \
  --command 'SET session_replication_role = replica' \
  --file "$WORK/data.sql"

echo "Restore finished. Photos: decrypt backups/attachments/*.gpg the same way and upload to the 'attachments' bucket."
