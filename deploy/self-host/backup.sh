#!/bin/sh
# Backs up a running Zmail bundle: the database as a pg_dump custom-format archive, and the files
# that cannot be regenerated (.env and postgres-tls/). Run it from cron once a day:
#
#   30 3 * * * /opt/zmail/src/deploy/self-host/backup.sh >> /var/log/zmail-backup.log 2>&1
#
# Backups go to ZMAIL_BACKUP_DIR (default /opt/zmail/backups) and are kept for
# ZMAIL_BACKUP_KEEP_DAYS days (default 14). The secrets archive holds every password and key of
# the instance, so the directory is private to root; copy both files off the server as well.
#
# When .env sets BACKUP_ENABLED=true, this script also invokes `backup-worker` (`backup:run`) to
# upload a client-side AES-256-GCM encrypted offsite backup to S3-compatible object storage and
# prune expired backups according to BACKUP_RETENTION_DAILY / BACKUP_RETENTION_WEEKLY. Set
# ZMAIL_BACKUP_TRIGGER=scheduled when calling from cron (default: manual).
#
# Restore into a fresh bundle (see README.md, "Backups", and
# docs/runbooks/offsite-backup-and-restore.md):
#   ./restore.sh --backup-id latest --force --reapply-roles
# Or from a local dump:
#   docker compose exec -T postgres pg_restore -U zmail -d zmail --clean --if-exists < zmail-<time>.dump

set -eu

here=$(cd "$(dirname "$0")" && pwd)
backup_dir=${ZMAIL_BACKUP_DIR:-/opt/zmail/backups}
keep_days=${ZMAIL_BACKUP_KEEP_DAYS:-14}
stamp=$(date -u +%Y%m%dT%H%M%SZ)

# Read a single key from a dotenv file without executing or sourcing it.
read_env_value() {
	env_file="$1"
	key="$2"
	[ -r "$env_file" ] || return 0
	awk -v key="$key" '
		/^[[:space:]]*#/ || /^[[:space:]]*$/ { next }
		{
			sub(/\r$/, "")
			line = $0
			sub(/^[[:space:]]*(export[[:space:]]+)?/, "", line)
			eq = index(line, "=")
			if (eq == 0) next
			k = substr(line, 1, eq - 1)
			sub(/[[:space:]]+$/, "", k)
			if (k != key) next
			v = substr(line, eq + 1)
			sub(/^[[:space:]]+/, "", v)
			if (substr(v, 1, 1) == "\"") {
				rest = substr(v, 2)
				q = index(rest, "\"")
				if (q > 0) v = substr(rest, 1, q - 1)
			} else if (substr(v, 1, 1) == "\047") {
				rest = substr(v, 2)
				q = index(rest, "\047")
				if (q > 0) v = substr(rest, 1, q - 1)
			} else {
				sub(/[[:space:]]+#.*$/, "", v)
				sub(/[[:space:]]+$/, "", v)
			}
			val = v
		}
		END { printf "%s", val }
	' "$env_file"
}

umask 077
mkdir -p "$backup_dir"
chmod 700 "$backup_dir"

dump="$backup_dir/zmail-$stamp.dump"
secrets="$backup_dir/zmail-secrets-$stamp.tar.gz"
partial="$dump.partial"
trap 'rm -f "$partial"' EXIT

cd "$here"
docker compose exec -T postgres pg_dump -U zmail -d zmail --format=custom --compress=6 > "$partial"

# A dump that pg_restore cannot list is not a backup.
tables=$(docker compose exec -T postgres pg_restore --list < "$partial" | grep -c ' TABLE ' || true)
if [ "$tables" -lt 1 ]; then
	echo "$(date -u +%FT%TZ) backup FAILED: the dump lists no tables" >&2
	exit 1
fi
mv "$partial" "$dump"
tar -czf "$secrets" -C "$here" .env postgres-tls

find "$backup_dir" -maxdepth 1 -type f \( -name 'zmail-*.dump' -o -name 'zmail-secrets-*.tar.gz' \) \
	-mtime +"$keep_days" -delete

size=$(du -h "$dump" | cut -f1)
echo "$(date -u +%FT%TZ) backup ok: $dump ($size, $tables tables) and $(basename "$secrets")"

backup_enabled=$(read_env_value "$here/.env" "BACKUP_ENABLED" | tr '[:upper:]' '[:lower:]')
if [ "$backup_enabled" = "true" ] || [ "$backup_enabled" = "1" ]; then
	trigger=${ZMAIL_BACKUP_TRIGGER:-manual}
	case "$trigger" in
	manual | scheduled) ;;
	*)
		echo "$(date -u +%FT%TZ) offsite backup FAILED: ZMAIL_BACKUP_TRIGGER must be manual or scheduled" >&2
		exit 1
		;;
	esac
	echo "$(date -u +%FT%TZ) starting offsite backup (trigger=$trigger)"
	docker compose --profile backup run --rm --no-deps backup-worker backup:run --trigger="$trigger"
	echo "$(date -u +%FT%TZ) offsite backup ok (trigger=$trigger)"
fi
