#!/bin/sh
set -eu

backup_dir="${1:-./backups}"
mkdir -p "$backup_dir"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
docker compose exec -T db pg_dump -U elsewhere -Fc elsewhere > "$backup_dir/elsewhere-$stamp.dump"
backend_id="$(docker compose ps -q backend)"
if [ -z "$backend_id" ]; then
  echo "The backend container is not running; database backup completed, media backup skipped." >&2
  exit 1
fi
docker run --rm --volumes-from "$backend_id" -v "$(cd "$backup_dir" && pwd):/backup" alpine:3.21 \
  tar -czf "/backup/media-$stamp.tar.gz" -C /app media
printf 'Created %s/elsewhere-%s.dump and %s/media-%s.tar.gz\n' "$backup_dir" "$stamp" "$backup_dir" "$stamp"
