#!/bin/sh
# Upgrades a running Zmail bundle to the source that is checked out, with a backup before and a
# check after:
#
#   git pull && ./upgrade.sh
#   ./upgrade.sh --rollback        # put the previous images back after a bad upgrade
#
# In order: check .env (check-env.sh), back up the database and secrets (backup.sh), keep the
# running images as `:previous`, build, start (the migrate job runs first), then smoke.sh and,
# while a mail-gateway service runs, the mail app ports (mail-check.sh --gateway-only). It stops
# at the first step that fails and says what state the instance is in.
#
# Nothing is changed before the backup has succeeded. --skip-backup is for an instance whose
# backup was taken moments ago by other means. backup.sh writes to a root-only directory, so run
# this as root (sudo), or point ZMAIL_BACKUP_DIR somewhere writable.
#
# --rollback re-tags the `:previous` images and restarts on them without building. It does not
# undo database migrations: the previous API then runs on the newer schema, which works when the
# migration only added things. When it does not, restore the backup taken before the upgrade
# (see "Backups" in README.md). Each upgrade replaces `:previous` with whatever was running, so
# roll back before trying a failed upgrade again.
# Exit status: 0 when every step passed, 1 otherwise, 2 for a usage error.
set -eu

PROGRAM="upgrade.sh"
dir="$(cd "$(dirname "$0")" && pwd)"
# Built locally by compose.yaml; zmail-backup exists only with the backup profile.
images="zmail-api zmail-web zmail-backup"

die() {
	echo "$PROGRAM: $*" >&2
	exit 1
}
step() { echo "== $*"; }

compose() {
	docker compose --project-directory "$dir" --file "$dir/compose.yaml" "$@"
}

rollback_hint() {
	echo "$PROGRAM: to return to the images that ran before: ./upgrade.sh --rollback" >&2
	echo "$PROGRAM: database migrations are not undone by that; the backup from this run is the way back if the previous version cannot run on the new schema" >&2
}

skip_backup=0
rollback=0
while [ "$#" -gt 0 ]; do
	case "$1" in
	--skip-backup) skip_backup=1 ;;
	--rollback) rollback=1 ;;
	*)
		echo "usage: $PROGRAM [--skip-backup] | --rollback" >&2
		exit 2
		;;
	esac
	shift
done

command -v docker >/dev/null 2>&1 || die "docker is required"
[ -f "$dir/.env" ] || die "$dir/.env is missing: this is not an installed bundle (run ./init-env.sh for a new one)"
origin="$(sed -n 's/^[[:space:]]*ZMAIL_PUBLIC_ORIGIN=//p' "$dir/.env" | tail -n 1 | sed 's/[[:space:]]*$//')"
[ -n "$origin" ] || die "ZMAIL_PUBLIC_ORIGIN is not set in .env"

verify() {
	step "checking the instance from outside"
	"$dir/smoke.sh" "$origin" || return 1
	if [ -n "$(compose ps --quiet --status running mail-gateway 2>/dev/null)" ]; then
		"$dir/mail-check.sh" --gateway-only || return 1
	fi
}

if [ "$rollback" -eq 1 ]; then
	found=0
	for image in $images; do
		if docker image inspect "$image:previous" >/dev/null 2>&1; then
			docker tag "$image:previous" "$image:selfhost"
			echo "restored $image:selfhost from $image:previous"
			found=1
		fi
	done
	[ "$found" -eq 1 ] || die "there are no :previous images: nothing to roll back to"
	step "starting the previous images"
	compose up -d --wait --no-build || die "the previous images did not start; see: docker compose logs --since 10m"
	verify || die "the previous images are running but the checks above failed"
	echo "rolled back to the previous images (database migrations were not undone)"
	exit 0
fi

step "checking .env"
"$dir/check-env.sh" || die "fix .env first; nothing was changed"

if [ "$skip_backup" -eq 1 ]; then
	step "backup skipped (--skip-backup)"
else
	step "backing up the database and secrets"
	"$dir/backup.sh" || die "the backup failed; nothing was changed"
fi

for image in $images; do
	if docker image inspect "$image:selfhost" >/dev/null 2>&1; then
		docker tag "$image:selfhost" "$image:previous"
	fi
done

step "building"
compose build || die "the build failed; the running instance was not touched"

step "starting (migrations run first)"
if ! compose up -d --wait; then
	echo "$PROGRAM: the new version did not start; see: docker compose logs --since 10m" >&2
	rollback_hint
	exit 1
fi

if ! verify; then
	echo "$PROGRAM: the new version is running but the checks above failed" >&2
	rollback_hint
	exit 1
fi

echo "upgraded. To prove that mail still goes out and comes back: ./mail-check.sh <account email>"
