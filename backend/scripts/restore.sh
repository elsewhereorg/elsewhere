#!/bin/sh
set -eu

if [ "${CONFIRM_RESTORE:-}" != "YES" ]; then
  echo "Restore replaces the current database and uploaded media. Set CONFIRM_RESTORE=YES to continue." >&2
  exit 2
fi
if [ "$#" -ne 2 ]; then
  echo "Usage: CONFIRM_RESTORE=YES $0 database.dump media.tar.gz" >&2
  exit 2
fi
database_dump="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
media_archive="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
backend_id="$(docker compose ps -q backend)"
if [ -z "$backend_id" ]; then
  echo "The backend container must be running so the media volume can be mounted." >&2
  exit 1
fi
docker compose stop backend worker beat
docker compose exec -T db dropdb -U elsewhere --if-exists elsewhere
docker compose exec -T db createdb -U elsewhere elsewhere
docker compose exec -T db pg_restore -U elsewhere -d elsewhere --no-owner < "$database_dump"
docker run --rm --volumes-from "$backend_id" -v "$(dirname "$media_archive"):/backup:ro" alpine:3.21 \
  sh -c 'rm -rf /app/media/* && tar -xzf "/backup/'"$(basename "$media_archive")"'" -C /app'
docker compose start backend worker beat
echo "Database and media restore completed. Restart the backend and workers to reload application state."
