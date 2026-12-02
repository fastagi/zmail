#!/bin/sh
# Verifies or restores an encrypted offsite Zmail backup from S3-compatible object storage into
# a PostgreSQL database. See README.md ("Backups") and
# docs/runbooks/offsite-backup-and-restore.md.
#
# Examples (self-host Docker Compose):
#   ./restore.sh --backup-id latest --verify-only
#   ./restore.sh --backup-id latest --reapply-roles               # fresh empty database
#   ./restore.sh --backup-id latest --force --reapply-roles       # overwrite non-empty database
#   ./restore.sh --backup-id 20261202T030000Z --reapply-roles --attachments-dir /var/lib/zmail/attachments
#
# Examples (direct host CLI against a fresh PostgreSQL database):
#   ./restore.sh --direct --backup-id latest --verify-only
#   ./restore.sh --direct --backup-id latest
#   ./restore.sh --direct --backup-id latest --force              # overwrite non-empty database
#
# Secrets are never printed and never passed as command-line arguments.

set -eu

PROGRAM="restore.sh"
dir="$(cd "$(dirname "$0")" && pwd)"

die() {
	echo "$PROGRAM: $*" >&2
	exit 1
}

usage() {
	code="${1:-2}"
	cat >&2 <<EOF
usage: $PROGRAM [options]

Options:
  --backup-id <id>         Backup ID to restore, or "latest" (default: latest)
  --verify-only            Download, decrypt, and verify without modifying the database
  --force                  Allow overwriting a non-empty target database (omitted for fresh DBs)
  --direct                 Run host fastbuild binary directly instead of Docker Compose
  --attachments-dir <path> Target directory for restored filesystem attachments
  --reapply-roles          Re-run postgres-init/zmail-roles.psql after Compose restore
  -h, --help               Show this help message
EOF
	exit "$code"
}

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

compose() {
	docker compose --project-directory "$dir" --file "$dir/compose.yaml" "$@"
}

backup_id="latest"
verify_only=0
force=0
direct=0
attachments_dir=""
reapply_roles=0

while [ "$#" -gt 0 ]; do
	case "$1" in
	--backup-id)
		[ "$#" -ge 2 ] || usage 2
		backup_id="$2"
		shift 2
		;;
	--backup-id=*)
		backup_id="${1#*=}"
		shift
		;;
	--verify-only)
		verify_only=1
		shift
		;;
	--force)
		force=1
		shift
		;;
	--direct)
		direct=1
		shift
		;;
	--attachments-dir)
		[ "$#" -ge 2 ] || usage 2
		attachments_dir="$2"
		shift 2
		;;
	--attachments-dir=*)
		attachments_dir="${1#*=}"
		shift
		;;
	--reapply-roles)
		reapply_roles=1
		shift
		;;
	-h | --help)
		usage 0
		;;
	*)
		echo "$PROGRAM: unknown option: $1" >&2
		usage 2
		;;
	esac
done

[ -n "$backup_id" ] || die "--backup-id must not be empty"

if [ "$verify_only" -eq 1 ] && [ "$force" -eq 1 ]; then
	die "--verify-only and --force are mutually exclusive"
fi
if [ "$verify_only" -eq 1 ] && [ "$reapply_roles" -eq 1 ]; then
	die "--reapply-roles cannot be used with --verify-only"
fi
if [ "$direct" -eq 1 ] && [ "$reapply_roles" -eq 1 ]; then
	die "--reapply-roles is only supported in Docker Compose mode (without --direct)"
fi

if [ "$direct" -eq 1 ]; then
	fastbuild_bin="${ZMAIL_FASTBUILD_BIN:-}"
	if [ -z "$fastbuild_bin" ]; then
		if command -v fastbuild >/dev/null 2>&1; then
			fastbuild_bin="$(command -v fastbuild)"
		elif [ -x /app/fastbuild ]; then
			fastbuild_bin="/app/fastbuild"
		elif [ -x /usr/local/bin/fastbuild ]; then
			fastbuild_bin="/usr/local/bin/fastbuild"
		else
			die "fastbuild binary not found (set ZMAIL_FASTBUILD_BIN or add fastbuild to PATH)"
		fi
	fi

	set -- backup:restore --backup-id="$backup_id"
	if [ "$verify_only" -eq 1 ]; then
		set -- "$@" --verify-only
	elif [ "$force" -eq 1 ]; then
		set -- "$@" --force
	fi
	if [ -n "$attachments_dir" ]; then
		set -- "$@" --attachments-dir="$attachments_dir"
	fi

	exec "$fastbuild_bin" "$@"
fi

command -v docker >/dev/null 2>&1 || die "docker is required (or pass --direct to use a host fastbuild binary)"
env_file="$dir/.env"
[ -r "$env_file" ] || die "$env_file is missing or unreadable: restore .env and postgres-tls/ first"

if [ "$verify_only" -eq 1 ]; then
	echo "$(date -u +%FT%TZ) verifying offsite backup (backup_id=$backup_id)"
	compose --profile backup run --rm --no-deps backup-worker \
		backup:restore --backup-id="$backup_id" --verify-only
	echo "$(date -u +%FT%TZ) backup verification ok (backup_id=$backup_id)"
	exit 0
fi

postgres_password="$(read_env_value "$env_file" "POSTGRES_PASSWORD")"
[ -n "$postgres_password" ] || die "POSTGRES_PASSWORD is missing in $env_file"

echo "$(date -u +%FT%TZ) ensuring postgres is running"
compose up -d --wait postgres

echo "$(date -u +%FT%TZ) stopping application services before restore"
compose --profile external-mail --profile backup stop \
	web api webhook-worker broadcast-worker external-mail-worker mail-zone-worker backup-worker \
	>/dev/null 2>&1 || true

# Build the docker compose run arguments without placing DB_PASSWORD in argv.
# Passing `-e DB_PASSWORD` without `=value` forwards it from this command's environment only.
set -- backup:restore --backup-id="$backup_id"
if [ "$force" -eq 1 ]; then
	set -- "$@" --force
fi
if [ -n "$attachments_dir" ]; then
	mkdir -p "$attachments_dir"
	abs_attachments="$(cd "$attachments_dir" && pwd)"
	echo "$(date -u +%FT%TZ) restoring offsite backup (backup_id=$backup_id, attachments_dir=$abs_attachments)"
	DB_PASSWORD="$postgres_password" compose --profile backup run --rm --no-deps \
		-e DB_USERNAME=zmail \
		-e DB_PASSWORD \
		-v "$abs_attachments:/restore-attachments:rw" \
		backup-worker \
		"$@" --attachments-dir=/restore-attachments
else
	echo "$(date -u +%FT%TZ) restoring offsite backup (backup_id=$backup_id)"
	DB_PASSWORD="$postgres_password" compose --profile backup run --rm --no-deps \
		-e DB_USERNAME=zmail \
		-e DB_PASSWORD \
		backup-worker \
		"$@"
fi
unset postgres_password

if [ "$reapply_roles" -eq 1 ]; then
	echo "$(date -u +%FT%TZ) re-applying Zmail database roles (zmail-roles.psql)"
	compose exec -T -u postgres postgres sh /docker-entrypoint-initdb.d/10-zmail-roles.sh
fi

echo "$(date -u +%FT%TZ) restore ok (backup_id=$backup_id)"
echo "next: run 'docker compose up -d --wait' in $dir to run pending migrations and start the stack,"
echo "      then verify with './smoke.sh <public origin>' and the post-restore checks in"
echo "      docs/runbooks/offsite-backup-and-restore.md."
