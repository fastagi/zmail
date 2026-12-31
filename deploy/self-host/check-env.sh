#!/bin/sh
# Checks deploy/self-host/.env before the stack is built or restarted:
#
#   ./check-env.sh
#
# It reads .env without sourcing it and reports, one line each, what would stop the stack from
# starting or would leave a feature half on: values still at their init-env.sh placeholders, a
# mail provider without its credentials, a Compose profile without what it needs, secrets that
# are too short. It contacts nothing, prints no secret, and changes nothing.
#
#   ok    a check that passed
#   warn  the stack starts, but something will not work as probably intended
#   FAIL  the stack will not start, or a feature that was turned on cannot work
#
# Exit status: 0 when nothing failed (warnings allowed), 1 otherwise.
set -u

PROGRAM="check-env.sh"
dir="$(cd "$(dirname "$0")" && pwd)"
env_file="$dir/.env"
# The nonroot user of the API image, which the mail gateway runs as.
gateway_uid=65532

[ "$#" -eq 0 ] || {
	echo "usage: $PROGRAM" >&2
	exit 2
}
[ -r "$env_file" ] || {
	echo "$PROGRAM: $env_file is missing or unreadable: run ./init-env.sh <public origin> first" >&2
	exit 1
}

failures=0
warnings=0
pass() { echo "ok    $*"; }
warn() {
	echo "warn  $*"
	warnings=$((warnings + 1))
}
fail() {
	echo "FAIL  $*"
	failures=$((failures + 1))
}

# Reads one plain KEY=value from .env without sourcing it. The last assignment wins, as in Compose.
value() {
	sed -n "s/^[[:space:]]*$1=//p" "$env_file" | tail -n 1 |
		sed 's/[[:space:]]*$//; s/^"\(.*\)"$/\1/; s/^'"'"'\(.*\)'"'"'$/\1/'
}
is_set() { [ -n "$(value "$1")" ]; }
is_true() { [ "$(value "$1")" = "true" ]; }

# need <VAR> <why>: the variable must have a value.
need() {
	if is_set "$1"; then return 0; fi
	fail "$1 is empty: $2"
	return 1
}
# need_length <VAR> <minimum> <why>: a secret that is set must be long enough.
need_length() {
	current="$(value "$1")"
	if [ -z "$current" ]; then
		fail "$1 is empty: $3"
		return 1
	fi
	if [ "${#current}" -lt "$2" ]; then
		fail "$1 is ${#current} characters, the minimum is $2: $3"
		return 1
	fi
	return 0
}
# has_profile <name>: whether COMPOSE_PROFILES turns the profile on.
has_profile() {
	case ",$(value COMPOSE_PROFILES)," in
	*",$1,"*) return 0 ;;
	esac
	return 1
}
# cert_covers <certificate file> <host>: see install-mail-cert.sh.
cert_covers() {
	if answer="$(openssl x509 -in "$1" -noout -checkhost "$2" 2>/dev/null)"; then
		case "$answer" in
		*"does match"*) return 0 ;;
		*"does NOT match"*) return 1 ;;
		esac
	fi
	wanted="$(printf '%s' "$2" | tr 'A-Z' 'a-z')"
	openssl x509 -in "$1" -noout -text 2>/dev/null | tr ',' '\n' | sed -n 's/^[[:space:]]*DNS://p' |
		tr 'A-Z' 'a-z' | grep -q -x -F -e "$wanted" -e "*.${wanted#*.}"
}

# --- The instance -------------------------------------------------------------------------------

origin="$(value ZMAIL_PUBLIC_ORIGIN)"
if printf '%s' "$origin" | grep -Eq '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$'; then
	case "$origin" in
	*example.com* | *example.org*) warn "ZMAIL_PUBLIC_ORIGIN is still an example address: $origin" ;;
	*) pass "public origin: $origin" ;;
	esac
else
	fail "ZMAIL_PUBLIC_ORIGIN must look like https://zmail.example.com (https, a host name, an optional port, no path): '$origin'"
fi

secrets_ok=1
need POSTGRES_PASSWORD "the database does not start without it" || secrets_ok=0
need POSTGRES_OWNER_PASSWORD "the migrate job cannot connect" || secrets_ok=0
need POSTGRES_APP_PASSWORD "the API and the workers cannot connect" || secrets_ok=0
need_length SESSION_SECRET 32 "the console cannot sign sessions" || secrets_ok=0
need_length WEBHOOK_ENCRYPTION_KEY 32 "the API refuses to start" || secrets_ok=0
need_length MAILBOX_INBOUND_SECRET 32 "inbound mail from the Email Worker is refused" || secrets_ok=0
[ "$secrets_ok" -eq 0 ] || pass "instance secrets are present and long enough"

if [ -f "$dir/postgres-tls/server.crt" ] && [ -f "$dir/postgres-tls/server.key" ]; then
	pass "database TLS pair is in postgres-tls/"
else
	fail "postgres-tls/server.crt and server.key are missing: restore them with the .env they belong to (they cannot be regenerated)"
fi

mode="$(ls -ln "$env_file" | awk '{print $1}')"
case "$mode" in
-rw-------*) pass ".env is private (mode 0600)" ;;
*) warn ".env holds every secret of the instance but its mode is $mode: chmod 0600 .env" ;;
esac

# --- Mail ---------------------------------------------------------------------------------------

domain="$(value MAILBOX_DOMAIN)"
case "$domain" in
'') fail "MAILBOX_DOMAIN is empty: set the domain mailboxes live on" ;;
*example.com | *example.org | *example.net)
	fail "MAILBOX_DOMAIN is still the placeholder '$domain': set the domain mailboxes live on"
	;;
*[!A-Za-z0-9.-]* | *..* | .* | *.) fail "MAILBOX_DOMAIN is not a domain name: '$domain'" ;;
*.*) pass "mailbox domain: $domain" ;;
*) fail "MAILBOX_DOMAIN is not a domain name: '$domain'" ;;
esac

provider="$(value MAILBOX_PROVIDER)"
provider="${provider:-cloudflare}"
cloudflare_ready=1
is_set MAILBOX_CLOUDFLARE_ACCOUNT_ID && is_set MAILBOX_CLOUDFLARE_API_TOKEN || cloudflare_ready=0
ses_ready=1
is_set MAILBOX_SES_REGION && is_set MAILBOX_SES_ACCESS_KEY_ID && is_set MAILBOX_SES_SECRET_ACCESS_KEY || ses_ready=0
case "$provider" in
cloudflare)
	if [ "$cloudflare_ready" -eq 1 ]; then
		pass "outbound mail: Cloudflare, credentials set"
	else
		fail "MAILBOX_PROVIDER=cloudflare needs MAILBOX_CLOUDFLARE_ACCOUNT_ID and MAILBOX_CLOUDFLARE_API_TOKEN (or set MAILBOX_PROVIDER=ses)"
	fi
	;;
ses)
	if [ "$ses_ready" -eq 1 ]; then
		pass "outbound mail: Amazon SES in $(value MAILBOX_SES_REGION), credentials set"
	else
		fail "MAILBOX_PROVIDER=ses needs MAILBOX_SES_REGION, MAILBOX_SES_ACCESS_KEY_ID, and MAILBOX_SES_SECRET_ACCESS_KEY"
	fi
	;;
*) fail "MAILBOX_PROVIDER must be cloudflare or ses, not '$provider'" ;;
esac
# Half-filled SES credentials are refused at startup even when SES is not the default.
if [ "$ses_ready" -eq 0 ] && { is_set MAILBOX_SES_REGION || is_set MAILBOX_SES_ACCESS_KEY_ID || is_set MAILBOX_SES_SECRET_ACCESS_KEY; }; then
	fail "MAILBOX_SES_REGION, MAILBOX_SES_ACCESS_KEY_ID, and MAILBOX_SES_SECRET_ACCESS_KEY must be set together"
fi

mail_from="$(value MAIL_FROM)"
system_provider="$(value MAIL_PROVIDER)"
system_provider="${system_provider:-cloudflare}"
case "$mail_from" in
'') warn "MAIL_FROM is empty: password resets and invitations are not sent by email" ;;
*example.com* | *example.org* | *example.net*)
	fail "MAIL_FROM is still the placeholder '$mail_from': use an address on $domain, or leave it empty to send no system mail"
	;;
*)
	if [ "$system_provider" = "cloudflare" ] && [ "$cloudflare_ready" -eq 0 ]; then
		fail "MAIL_FROM is set and MAIL_PROVIDER=cloudflare, but the Cloudflare credentials are empty: fill them in, or empty MAIL_FROM"
	else
		pass "system mail (password resets, invitations) from $mail_from"
	fi
	;;
esac

if is_true MAILBOX_CUSTOM_DOMAINS_ENABLED; then
	custom_ok=1
	need MAILBOX_CLOUDFLARE_EMAIL_WORKER "organizations' own domains route to this Email Worker" || custom_ok=0
	if [ "$cloudflare_ready" -eq 0 ]; then
		fail "MAILBOX_CUSTOM_DOMAINS_ENABLED=true needs the Cloudflare account and a token with Zone: Edit"
		custom_ok=0
	fi
	[ "$custom_ok" -eq 0 ] || pass "organizations' own domains are on (the token's permissions are not checked here)"
fi

# --- Compose profiles ---------------------------------------------------------------------------

profiles="$(value COMPOSE_PROFILES)"
for profile in $(printf '%s' "$profiles" | tr ',' ' '); do
	case "$profile" in
	mail-gateway | external-mail | backup) ;;
	*) fail "COMPOSE_PROFILES names '$profile', which this bundle does not have (mail-gateway, external-mail, backup)" ;;
	esac
done
case "$profiles" in
*" "*) fail "COMPOSE_PROFILES must be comma-separated without spaces: '$profiles'" ;;
esac

# Mail apps.
if has_profile mail-gateway; then
	gateway_ok=1
	need_length MAIL_APP_PASSWORD_PEPPER 32 "the mail gateway refuses to start without it" || gateway_ok=0
	mail_host="$(value ZMAIL_MAIL_HOST)"
	if [ -z "$mail_host" ]; then
		fail "ZMAIL_MAIL_HOST is empty: it is the server name the console tells members to put in their mail apps"
		gateway_ok=0
	fi
	cert="$dir/mail-tls/fullchain.pem"
	key="$dir/mail-tls/privkey.pem"
	if [ ! -f "$cert" ] || [ ! -f "$key" ]; then
		fail "mail-tls/fullchain.pem and privkey.pem are missing: sudo ./install-mail-cert.sh <fullchain.pem> <privkey.pem>"
		gateway_ok=0
	else
		owner="$(ls -ln "$key" | awk '{print $3}')"
		[ "$owner" = "$gateway_uid" ] || {
			fail "mail-tls/privkey.pem belongs to uid $owner, the gateway runs as $gateway_uid and cannot read it: install it with ./install-mail-cert.sh"
			gateway_ok=0
		}
		if command -v openssl >/dev/null 2>&1; then
			if ! openssl x509 -in "$cert" -noout -checkend 0 >/dev/null 2>&1; then
				fail "the certificate in mail-tls/ has expired (or is not a certificate): install a current one with ./install-mail-cert.sh"
				gateway_ok=0
			else
				if ! openssl x509 -in "$cert" -noout -checkend 1209600 >/dev/null 2>&1; then
					warn "the certificate in mail-tls/ expires within 14 days ($(openssl x509 -in "$cert" -noout -enddate | cut -d= -f2)): renew it and run ./install-mail-cert.sh again"
				fi
				if [ -n "$mail_host" ] && ! cert_covers "$cert" "$mail_host"; then
					fail "the certificate in mail-tls/ does not cover ZMAIL_MAIL_HOST ($mail_host): mail apps would refuse it"
					gateway_ok=0
				fi
			fi
		else
			warn "openssl is not installed: the certificate in mail-tls/ was not checked"
		fi
	fi
	[ "$gateway_ok" -eq 0 ] || pass "mail apps: the gateway serves $mail_host with a certificate in mail-tls/"
elif is_set MAIL_APP_PASSWORD_PEPPER; then
	warn "MAIL_APP_PASSWORD_PEPPER is set but COMPOSE_PROFILES lacks mail-gateway: members can create mail client passwords that no service accepts"
fi

# Mail connectors.
if is_set EXTERNAL_MAIL_PROVIDERS; then
	connectors_ok=1
	need_length MAILBOX_SECRET_ENCRYPTION_KEY 32 "it seals the connectors' stored grants and passwords" || connectors_ok=0
	for connector in $(value EXTERNAL_MAIL_PROVIDERS | tr ',' ' '); do
		case "$connector" in
		gmail)
			is_set EXTERNAL_MAIL_GMAIL_CLIENT_ID && is_set EXTERNAL_MAIL_GMAIL_CLIENT_SECRET && is_set EXTERNAL_MAIL_REDIRECT_URL || {
				fail "the gmail connector needs EXTERNAL_MAIL_GMAIL_CLIENT_ID, EXTERNAL_MAIL_GMAIL_CLIENT_SECRET, and EXTERNAL_MAIL_REDIRECT_URL"
				connectors_ok=0
			}
			;;
		outlook)
			is_set EXTERNAL_MAIL_OUTLOOK_CLIENT_ID && is_set EXTERNAL_MAIL_OUTLOOK_CLIENT_SECRET && is_set EXTERNAL_MAIL_REDIRECT_URL || {
				fail "the outlook connector needs EXTERNAL_MAIL_OUTLOOK_CLIENT_ID, EXTERNAL_MAIL_OUTLOOK_CLIENT_SECRET, and EXTERNAL_MAIL_REDIRECT_URL"
				connectors_ok=0
			}
			;;
		imap) ;;
		*)
			fail "EXTERNAL_MAIL_PROVIDERS names '$connector'; it is a comma list of gmail, outlook, and imap"
			connectors_ok=0
			;;
		esac
	done
	if has_profile external-mail; then
		[ "$connectors_ok" -eq 0 ] || pass "mail connectors: $(value EXTERNAL_MAIL_PROVIDERS), synced by external-mail-worker"
	else
		warn "EXTERNAL_MAIL_PROVIDERS is set but COMPOSE_PROFILES lacks external-mail: accounts bind and are never synced"
	fi
elif has_profile external-mail; then
	warn "COMPOSE_PROFILES has external-mail but EXTERNAL_MAIL_PROVIDERS is empty: the worker exits at once and keeps restarting"
fi

# Offsite backups.
if is_true BACKUP_ENABLED; then
	backup_ok=1
	need BACKUP_ENDPOINT "the S3-compatible endpoint backups are uploaded to" || backup_ok=0
	need BACKUP_BUCKET "the bucket backups are uploaded to" || backup_ok=0
	need BACKUP_ACCESS_KEY_ID "the bucket credential" || backup_ok=0
	need BACKUP_SECRET_ACCESS_KEY "the bucket credential" || backup_ok=0
	need_length BACKUP_ENCRYPTION_KEY 32 "backups are encrypted with it before upload" || backup_ok=0
	case "$(value BACKUP_ENDPOINT)" in
	'' | https://*) ;;
	*)
		fail "BACKUP_ENDPOINT must start with https:// in production"
		backup_ok=0
		;;
	esac
	if has_profile backup; then
		[ "$backup_ok" -eq 0 ] || pass "offsite backups: to bucket $(value BACKUP_BUCKET), scheduled by backup-worker"
	else
		warn "BACKUP_ENABLED=true but COMPOSE_PROFILES lacks backup: offsite backups run only when backup.sh is called"
	fi
elif has_profile backup; then
	warn "COMPOSE_PROFILES has backup but BACKUP_ENABLED is not true: backup-worker has nothing to do"
else
	warn "offsite backups are off: schedule ./backup.sh and copy its files off this server (see Backups in README.md)"
fi

# --- Verdict ------------------------------------------------------------------------------------

if [ "$failures" -eq 0 ]; then
	if [ "$warnings" -eq 0 ]; then
		echo "the configuration is ready"
	else
		echo "the configuration is ready, with $warnings warning(s)"
	fi
	exit 0
fi
echo "$failures problem(s) to fix in $env_file before starting the stack"
exit 1
