#!/bin/sh
# Creates deploy/self-host/.env (mode 0600) and the database TLS pair, once.
#
#   ./init-env.sh https://zmail.example.com
#   ./init-env.sh https://zmail.example.com --mail-domain mail.example.com --provider cloudflare
#
# On a terminal it asks for what the options did not give: the mail domain, the outbound provider
# (cloudflare or ses), and that provider's credentials (typed without echo, never an argument).
# An empty answer leaves the placeholder for editing .env later, and --no-prompt asks nothing.
# ./check-env.sh then says what is still missing.
#
# The first argument is the public origin: the https address browsers and hosts use, exactly as the
# reverse proxy serves it (scheme, host, optional port, nothing after it). Every secret is drawn
# from the system CSPRNG through `openssl rand`; none is printed. An existing .env is never
# overwritten: delete it yourself only when you mean to throw the instance away, because the
# values in it cannot be regenerated (see README.md in this directory, "Secrets").
set -eu

die() {
	echo "init-env.sh: $*" >&2
	exit 1
}

usage="usage: init-env.sh <public origin> [--mail-domain <domain>] [--provider cloudflare|ses] [--no-prompt], for example https://zmail.example.com"
[ "$#" -ge 1 ] || die "$usage"
origin="$1"
shift
mail_domain=""
provider=""
prompt=1
while [ "$#" -gt 0 ]; do
	case "$1" in
	--mail-domain)
		[ "$#" -ge 2 ] || die "$usage"
		mail_domain="$2"
		shift 2
		;;
	--provider)
		[ "$#" -ge 2 ] || die "$usage"
		provider="$2"
		shift 2
		;;
	--no-prompt)
		prompt=0
		shift
		;;
	*) die "$usage" ;;
	esac
done
[ -t 0 ] || prompt=0

command -v openssl >/dev/null 2>&1 || die "openssl is required"

# Production mode needs https (the session cookie is Secure and carries the __Host- prefix) and
# refuses loopback origins.
if ! printf '%s' "$origin" | grep -Eq '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$'; then
	die "the public origin must look like https://zmail.example.com (https, a host name, an optional port, no path or trailing slash): $origin"
fi
case "$origin" in
*localhost* | *127.0.0.1*) die "the public origin must not be a loopback address: production mode refuses it" ;;
esac

dir="$(cd "$(dirname "$0")" && pwd)"
env_file="$dir/.env"
tls_dir="$dir/postgres-tls"

[ ! -e "$env_file" ] || die "$env_file already exists; it is never overwritten"
[ ! -e "$tls_dir" ] || die "$tls_dir already exists without a .env; move it away or restore the .env that belongs to it"

valid_domain() {
	printf '%s' "$1" | grep -Eq '^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$'
}
# ask <question>: reads one line into $answer. ask_secret does the same without echo.
ask() {
	printf '%s' "$1" >&2
	IFS= read -r answer || answer=""
}
saved_tty=""
restore_tty() {
	if [ -n "$saved_tty" ]; then
		stty "$saved_tty" 2>/dev/null || true
		saved_tty=""
	fi
}
ask_secret() {
	saved_tty="$(stty -g)"
	trap 'restore_tty; exit 130' INT TERM HUP
	stty -echo
	ask "$1"
	restore_tty
	trap - INT TERM HUP
	printf '\n' >&2
}
# A secret goes into .env as one plain token: nothing a dotenv reader would split or expand.
plain_value() {
	case "$2" in
	*[!A-Za-z0-9_./+=:@-]*) die "$1 has characters this script will not write to .env; leave it empty and edit .env by hand" ;;
	esac
}

if [ "$prompt" -eq 1 ] && [ -z "$mail_domain" ]; then
	ask "Mail domain, the part after @ in mailbox addresses (Enter to set it later): "
	mail_domain="$answer"
fi
[ -z "$mail_domain" ] || valid_domain "$mail_domain" || die "not a domain name: $mail_domain"
mail_domain="$(printf '%s' "$mail_domain" | tr 'A-Z' 'a-z')"

if [ "$prompt" -eq 1 ] && [ -z "$provider" ]; then
	ask "Outbound mail provider, cloudflare or ses [cloudflare]: "
	provider="$answer"
fi
provider="${provider:-cloudflare}"
case "$provider" in
cloudflare | ses) ;;
*) die "the provider must be cloudflare or ses: $provider" ;;
esac

cf_account=""
cf_token=""
ses_region=""
ses_key_id=""
ses_secret=""
if [ "$prompt" -eq 1 ]; then
	if [ "$provider" = "cloudflare" ]; then
		ask "Cloudflare account ID (Enter to set it later): "
		cf_account="$answer"
		ask_secret "Cloudflare API token with Email Sending permission (not echoed, Enter to set it later): "
		cf_token="$answer"
	else
		ask "AWS Region of the SES identities, for example us-east-1 (Enter to set it later): "
		ses_region="$answer"
		ask "AWS access key ID (Enter to set it later): "
		ses_key_id="$answer"
		ask_secret "AWS secret access key (not echoed, Enter to set it later): "
		ses_secret="$answer"
	fi
fi
plain_value "the Cloudflare account ID" "$cf_account"
plain_value "the Cloudflare API token" "$cf_token"
plain_value "the AWS Region" "$ses_region"
plain_value "the AWS access key ID" "$ses_key_id"
plain_value "the AWS secret access key" "$ses_secret"

# System mail (password resets, invitations) goes through Cloudflare only, so it stays off until
# the Cloudflare credentials and the domain are both known.
mail_from=""
if [ -z "$mail_domain" ]; then
	[ "$provider" != "cloudflare" ] || mail_from="Zmail <noreply@mail.example.com>"
elif [ "$provider" = "cloudflare" ]; then
	mail_from="Zmail <noreply@$mail_domain>"
fi
# Unset SES values stay commented out: the API refuses a half-filled set.
ses_line() {
	if [ -n "$2" ]; then printf '%s=%s' "$1" "$2"; else printf '#%s=' "$1"; fi
}

umask 077

random_hex() {
	value="$(openssl rand -hex "$1")" || die "openssl rand failed"
	[ "${#value}" -eq $(($1 * 2)) ] || die "openssl rand returned an unexpected value"
	printf '%s' "$value"
}

postgres_password="$(random_hex 24)"
postgres_owner_password="$(random_hex 24)"
postgres_app_password="$(random_hex 24)"
session_secret="$(random_hex 32)"
webhook_key="$(random_hex 32)"
inbound_secret="$(random_hex 32)"
app_password_pepper="$(random_hex 32)"
# Mail apps reach the gateway at the console's host name unless .env names another one.
mail_host="$(printf '%s' "$origin" | sed 's|^https://||; s|:[0-9]*$||')"

# A self-signed pair for the database listener. The API connects with sslmode=require inside the
# private Compose network: the link is encrypted, the certificate is not verified.
mkdir "$tls_dir"
if ! openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=postgres" \
	-keyout "$tls_dir/server.key" -out "$tls_dir/server.crt" >/dev/null 2>&1; then
	rm -rf "$tls_dir"
	die "openssl could not create the database TLS pair"
fi
chmod 0600 "$tls_dir/server.key"
chmod 0644 "$tls_dir/server.crt"

tmp_file="$env_file.tmp.$$"
trap 'rm -f "$tmp_file"' EXIT
cat >"$tmp_file" <<EOF
# Zmail self-hosting configuration. Written by init-env.sh; keep it private and back it up
# together with postgres-tls/. Every variable is described in README.md in this directory.

ZMAIL_PUBLIC_ORIGIN=$origin

ZMAIL_WEB_PORT=18990
ZMAIL_API_PORT=18991

# The bootstrap superuser (administration only), the schema owner (the migrate job), and the
# API's runtime role. See README.md in this directory.
POSTGRES_PASSWORD=$postgres_password
POSTGRES_OWNER_PASSWORD=$postgres_owner_password
POSTGRES_APP_PASSWORD=$postgres_app_password
SESSION_SECRET=$session_secret
WEBHOOK_ENCRYPTION_KEY=$webhook_key

# Public sign-up stays closed: create accounts with ./create-user.sh.
AUTH_REGISTRATION_ENABLED=false

# Mail. Set the sender domain and fill in the credentials for the selected provider.
MAILBOX_DOMAIN=${mail_domain:-mail.example.com}
MAILBOX_PROVIDER=$provider
MAILBOX_CLOUDFLARE_ACCOUNT_ID=$cf_account
MAILBOX_CLOUDFLARE_API_TOKEN=$cf_token
# Amazon SES outbound. Set MAILBOX_PROVIDER=ses to make it the deployment default.
$(ses_line MAILBOX_SES_REGION "$ses_region")
$(ses_line MAILBOX_SES_ACCESS_KEY_ID "$ses_key_id")
$(ses_line MAILBOX_SES_SECRET_ACCESS_KEY "$ses_secret")
#MAILBOX_SES_SESSION_TOKEN=
#MAILBOX_SES_CONFIGURATION_SET=
#MAILBOX_SES_SNS_TOPIC_ARN=
# Shared with the Cloudflare Email Worker: set the Worker secret MAILBOX_INBOUND_SECRET to this value.
MAILBOX_INBOUND_SECRET=$inbound_secret
MAILBOX_DAILY_SEND_LIMIT=200
# Organizations' own domains. Turning this on needs the Email Worker name and a token that also has
# Account -> Zone: Edit, DNS Edit, Zone Settings Edit, Email Routing Rules Edit, and Email Sending
# Edit, with zone resources set to all zones of the account: Zmail creates zones for domains the
# account does not hold yet. Keep zones organizations must not use in a separate Cloudflare account.
MAILBOX_CUSTOM_DOMAINS_ENABLED=false
# System mail (password resets, invitations) through Cloudflare from an address on MAILBOX_DOMAIN.
# It needs the Cloudflare credentials above even when MAILBOX_PROVIDER is ses; empty leaves it off.
MAIL_PROVIDER=cloudflare
MAIL_FROM=$mail_from
MAILBOX_CLOUDFLARE_EMAIL_WORKER=

# Mail apps (Outlook, Apple Mail, Thunderbird, phones) over IMAP and SMTP. Off by default. To turn
# it on: uncomment MAIL_APP_PASSWORD_PEPPER, install a certificate for ZMAIL_MAIL_HOST with
# ./install-mail-cert.sh, open ports 993, 465, and 587, and add mail-gateway to COMPOSE_PROFILES
# (for example COMPOSE_PROFILES=mail-gateway). See "Mail Apps" in README.md. The pepper keys the
# hash of every mail client password: changing it later makes all of them stop working.
ZMAIL_MAIL_HOST=$mail_host
#MAIL_APP_PASSWORD_PEPPER=$app_password_pepper

# Encrypted offsite backups to S3-compatible object storage (Cloudflare R2, AWS S3, MinIO, etc.).
# Off by default. To enable scheduled backups, set BACKUP_ENABLED=true, uncomment and fill in the
# values below, and add 'backup' to COMPOSE_PROFILES (for example COMPOSE_PROFILES=backup, or
# COMPOSE_PROFILES=external-mail,backup). See README.md and
# docs/runbooks/offsite-backup-and-restore.md.
# Generate BACKUP_ENCRYPTION_KEY with: openssl rand -hex 32 (>= 32 characters). Store a copy of
# BACKUP_ENCRYPTION_KEY outside this server and NEVER inside the backup bucket: without it,
# encrypted backups cannot be decrypted.
BACKUP_ENABLED=false
#BACKUP_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
#BACKUP_REGION=auto
#BACKUP_BUCKET=zmail-backups
#BACKUP_PREFIX=zmail-backups
#BACKUP_ACCESS_KEY_ID=
#BACKUP_SECRET_ACCESS_KEY=
#BACKUP_ENCRYPTION_KEY=
#BACKUP_ATTACHMENTS_DIR=
#BACKUP_RETENTION_DAILY=7
#BACKUP_RETENTION_WEEKLY=4
#BACKUP_SCHEDULE_INTERVAL=24h
#BACKUP_REQUEST_TIMEOUT=5m
EOF
chmod 0600 "$tmp_file"
mv "$tmp_file" "$env_file"
trap - EXIT

echo "wrote $env_file (mode 0600) and $tls_dir/"
echo "public origin: $origin"
echo "next: ./check-env.sh lists what is still to fill in $env_file (mail domain, provider credentials),"
echo "      then: docker compose build && docker compose up -d --wait   (run in $dir)"
echo "      then: ./create-user.sh, ./smoke.sh, and ./mail-check.sh to prove mail goes out and comes back"
