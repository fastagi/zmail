#!/bin/sh
# Proves that a running Zmail instance really sends and receives mail, which smoke.sh does not:
#
#   ./mail-check.sh owner@example.com
#   ./mail-check.sh owner@example.com --mailbox support@example.com --timeout 300
#
# It signs in as the given account, sends one message from a mailbox to that mailbox's own
# address, and waits for it to come back. The message leaves through the outbound provider
# (Cloudflare Email Sending or Amazon SES) and returns through the domain's MX and the mail edge
# (the Cloudflare Email Worker), so one pass covers both directions. The two copies (sent and
# received) stay in the mailbox as the record of the check, and the send counts against the
# organization's daily send limit.
#
# When a mail-gateway service is running, or a mail host is named, it also checks from this
# server that the IMAP and SMTP ports answer with a certificate valid for the host mail apps use
# (ZMAIL_MAIL_HOST in .env; --mail-host, or --imap-host and --smtp-host, name others).
# --gateway-only runs just that part: it signs in to nothing and needs no password.
#
#   ./mail-check.sh --gateway-only --imap-host imap.example.com --smtp-host smtp.example.com
#
# The password is asked for on the terminal (not echoed), or read from the first line of
# --password-file. It is never a command-line argument and never printed. The calls go to the
# API inside the private Compose network, from the console container.
# Exit status: 0 when every check passes, 1 otherwise, 2 for a usage error.
set -eu

PROGRAM="mail-check.sh"
dir="$(cd "$(dirname "$0")" && pwd)"

saved_tty=""
cleanup() {
	if [ -n "$saved_tty" ]; then
		stty "$saved_tty" 2>/dev/null || true
		saved_tty=""
	fi
}
trap cleanup EXIT
trap 'cleanup; exit 129' HUP
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

die() {
	echo "$PROGRAM: $*" >&2
	exit 1
}

usage() {
	echo "usage: $PROGRAM <email> [--mailbox <address>] [--organization <id, slug, or name>] [--timeout <seconds>] [--password-file <file>]" >&2
	echo "       [--mail-host <host> | --imap-host <host> --smtp-host <host>] [--skip-gateway]" >&2
	echo "       $PROGRAM --gateway-only [--mail-host <host> | --imap-host <host> --smtp-host <host>]" >&2
	exit 2
}

compose() {
	docker compose --project-directory "$dir" --file "$dir/compose.yaml" "$@"
}

email=""
mailbox=""
organization=""
timeout="180"
password_file=""
skip_gateway=0
gateway_only=0
imap_host=""
smtp_host=""
while [ "$#" -gt 0 ]; do
	case "$1" in
	--mailbox)
		[ "$#" -ge 2 ] || usage
		mailbox="$2"
		shift 2
		;;
	--organization)
		[ "$#" -ge 2 ] || usage
		organization="$2"
		shift 2
		;;
	--timeout)
		[ "$#" -ge 2 ] || usage
		timeout="$2"
		shift 2
		;;
	--password-file)
		[ "$#" -ge 2 ] || usage
		password_file="$2"
		shift 2
		;;
	--skip-gateway)
		skip_gateway=1
		shift
		;;
	--gateway-only)
		gateway_only=1
		shift
		;;
	--mail-host)
		[ "$#" -ge 2 ] || usage
		imap_host="$2"
		smtp_host="$2"
		shift 2
		;;
	--imap-host)
		[ "$#" -ge 2 ] || usage
		imap_host="$2"
		shift 2
		;;
	--smtp-host)
		[ "$#" -ge 2 ] || usage
		smtp_host="$2"
		shift 2
		;;
	-h | --help) usage ;;
	-*) usage ;;
	*)
		[ -z "$email" ] || usage
		email="$1"
		shift
		;;
	esac
done
if [ "$gateway_only" -eq 1 ]; then
	[ -z "$email" ] && [ "$skip_gateway" -eq 0 ] || usage
else
	[ -n "$email" ] || usage
fi

one_line() {
	case "$2" in
	*"
"*) die "$1 must be a single line" ;;
	esac
}
one_line "the email" "$email"
one_line "the mailbox" "$mailbox"
one_line "the organization" "$organization"
case "$timeout" in
'' | *[!0-9]*) die "--timeout must be a number of seconds" ;;
esac
[ "$timeout" -ge 10 ] && [ "$timeout" -le 3600 ] || die "--timeout must be between 10 and 3600 seconds"
for host in "$imap_host" "$smtp_host"; do
	case "$host" in
	*[!A-Za-z0-9.-]*) die "not a host name: $host" ;;
	esac
done

failures=0

# Signs in, sends one message to the mailbox's own address, and waits for it to come back.
mail_loop() {
command -v docker >/dev/null 2>&1 || die "docker is required"
[ -f "$dir/.env" ] || die "$dir/.env is missing: run ./init-env.sh first"
[ -n "$(compose ps --quiet --status running web 2>/dev/null)" ] || die "the stack is not running: docker compose up -d"

if [ -n "$password_file" ]; then
	[ -r "$password_file" ] || die "cannot read $password_file"
	IFS= read -r password <"$password_file" || [ -n "$password" ] || die "$password_file is empty"
elif [ -t 0 ]; then
	saved_tty="$(stty -g)"
	stty -echo
	printf 'Password for %s (not echoed): ' "$email" >&2
	IFS= read -r password
	printf '\n' >&2
	stty "$saved_tty"
	saved_tty=""
else
	die "no terminal to ask for the password: pass --password-file <file>"
fi
[ -n "$password" ] || die "the password is empty"

# Runs inside the console container. Input arrives on stdin, one value per line, so the password
# is in no argument list and no environment.
script='
const [email, wantedMailbox, wantedOrganization, timeoutText, password] =
  require("node:fs").readFileSync(0, "utf8").split("\n");
const base = "http://api:8025";
const timeoutMs = Number(timeoutText) * 1000;
const pass = (message) => console.log("ok    " + message);
const stop = (message, hints = []) => {
  console.log("FAIL  " + message);
  for (const hint of hints) console.log("      " + hint);
  process.exitCode = 1;
};
async function call(method, path, { token, organizationId, body, headers = {} } = {}) {
  const all = { ...headers };
  if (body !== undefined) all["content-type"] = "application/json";
  if (token) all.authorization = "Bearer " + token;
  if (organizationId) all["Organization-Id"] = String(organizationId);
  const response = await fetch(base + path, {
    method, headers: all, body: body === undefined ? undefined : JSON.stringify(body),
  });
  let payload = null;
  try { payload = await response.json(); } catch { /* an empty or non-JSON body */ }
  return { status: response.status, payload };
}
const why = (result) =>
  "HTTP " + result.status + " " + (result.payload?.error_code ?? "") + " " + (result.payload?.message ?? "");
const rows = (payload) => (Array.isArray(payload?.data) ? payload.data : payload?.data?.items ?? []);

(async () => {
  const login = await call("POST", "/v1/login", { body: { username: email, password } });
  const token = login.payload?.data?.access_token;
  if (login.status !== 200 || !token) return stop("sign in as " + email + ": " + why(login));
  pass("signed in as " + email);
  try {
    const listed = await call("GET", "/v1/organizations", { token });
    if (listed.status !== 200) return stop("list organizations: " + why(listed));
    let organizations = rows(listed.payload);
    if (wantedOrganization) {
      organizations = organizations.filter((item) =>
        [String(item.id), item.slug, item.name].includes(wantedOrganization));
      if (organizations.length === 0) return stop("no organization \"" + wantedOrganization + "\" for this account");
    }
    let chosen = null;
    for (const item of organizations) {
      const mailboxes = await call("GET", "/v1/mailboxes", { token, organizationId: item.id });
      if (mailboxes.status !== 200) continue;
      const usable = rows(mailboxes.payload).filter((box) =>
        box.origin === "zmail" && box.access?.view && box.access?.send &&
        (!wantedMailbox || box.address.toLowerCase() === wantedMailbox.toLowerCase()));
      if (usable.length > 0) { chosen = { organization: item, mailbox: usable[0] }; break; }
    }
    if (!chosen) {
      return stop(
        wantedMailbox ? "the mailbox " + wantedMailbox + " is not one this account can read and send from"
          : "this account has no Zmail mailbox it can read and send from",
        [wantedMailbox ? "check the address, and that it is a Zmail mailbox this account may send from"
          : "create a mailbox in the console first"]);
    }
    const { organization, mailbox } = chosen;
    pass("using " + mailbox.address + " in \"" + organization.name + "\"");

    const mark = require("node:crypto").randomBytes(6).toString("hex");
    const scope = { token, organizationId: organization.id };
    const messages = "/v1/mailboxes/" + mailbox.id + "/messages";
    const startedAt = Date.now();
    const sent = await call("POST", messages, {
      ...scope,
      headers: { "Idempotency-Key": "mail-check-" + mark },
      body: {
        to: [mailbox.address],
        subject: "Zmail mail check " + mark,
        text: "Sent by deploy/self-host/mail-check.sh to prove that this instance sends and receives mail. Safe to delete.",
      },
    });
    if (sent.status === 202) {
      return stop("outbound: the message was queued, not sent (" + (sent.payload?.data?.queued_reason ?? "queued") + ")",
        ["the organization reached its rolling 24-hour send limit (MAILBOX_DAILY_SEND_LIMIT); run the check again later"]);
    }
    if (sent.status !== 201 && sent.status !== 200) {
      return stop("outbound: the provider did not take the message: " + why(sent), [
        "check MAILBOX_PROVIDER and its credentials in .env, and that the sender domain is verified with the provider",
        "docker compose logs --since 5m api",
      ]);
    }
    pass("outbound: the provider accepted the message (HTTP " + sent.status + ")");

    const query = messages + "?direction=inbound&per_page=5&q=" + encodeURIComponent(mark);
    while (Date.now() - startedAt < timeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const found = await call("GET", query, scope);
      if (found.status === 200 && rows(found.payload).length > 0) {
        return pass("inbound: the message came back after " + Math.round((Date.now() - startedAt) / 1000) + " s");
      }
      if (found.status !== 200 && found.status !== 422) return stop("inbound: reading the mailbox failed: " + why(found));
    }
    stop("inbound: the message did not come back within " + timeoutText + " s", [
      "the domain of " + mailbox.address + " must route its mail to the Email Worker (MX on Cloudflare, catch-all rule to the Worker)",
      "the Worker needs MAILBOX_INBOUND_URL = <public origin>/v1/inbound-mail-messages and the MAILBOX_INBOUND_SECRET from .env",
      "docker compose logs --since 10m api | grep -i inbound",
      "a slow provider can take longer: run again with --timeout 600",
    ]);
  } finally {
    await call("POST", "/v1/logout", { token, body: {} }).catch(() => {});
  }
})().catch((error) => stop("unexpected failure: " + error.message));
'

printf '%s\n%s\n%s\n%s\n%s' "$email" "$mailbox" "$organization" "$timeout" "$password" |
	compose exec -T web node -e "$script" || failures=$((failures + 1))
unset password
}
[ "$gateway_only" -eq 1 ] || mail_loop

# Reads one plain KEY=value from .env without sourcing it; empty when there is no .env.
env_value() {
	[ -r "$dir/.env" ] || return 0
	sed -n "s/^[[:space:]]*$1=//p" "$dir/.env" | tail -n 1 | sed 's/[[:space:]]*$//; s/^"\(.*\)"$/\1/'
}

# cert_covers <certificate file> <host>: whether the certificate names the host. Uses
# `x509 -checkhost` where the local openssl has it (OpenSSL 1.1+); older LibreSSL does not, so it
# falls back to the certificate's DNS names, with a wildcard covering one label.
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

# gateway_port <label> <host> <port> [s_client options]: the chain must verify and the
# certificate must cover the host. The verdict is read from s_client's own "Verify return code"
# line, since its exit status differs between OpenSSL and LibreSSL (LibreSSL fails on the closed
# stdin of a good session). The host is checked with `x509 -checkhost` on the certificate the
# server presented (`s_client -verify_hostname` is OpenSSL only).
gateway_port() {
	label="$1"
	host="$2"
	port="$3"
	shift 3
	openssl s_client -connect "$host:$port" -servername "$host" -verify_return_error "$@" \
		</dev/null >"$work/tls.out" 2>"$work/tls.err" || true
	if ! grep -q 'Verify return code: 0 (ok)' "$work/tls.out"; then
		reason="$(grep -h -m 1 'Verify return code' "$work/tls.out" | sed 's/^[[:space:]]*//')"
		[ -n "$reason" ] || reason="$(grep -h -i -m 1 -E 'verify error|refused|timed out|errno|unable|not known|no route' "$work/tls.err" "$work/tls.out" | head -n 1)"
		echo "FAIL  mail apps: $label on $host:$port: ${reason:-no TLS session}"
		failures=$((failures + 1))
	elif ! cert_covers "$work/tls.out" "$host"; then
		echo "FAIL  mail apps: $label on $host:$port: the certificate does not cover $host"
		failures=$((failures + 1))
	else
		echo "ok    mail apps: $label answers on $host:$port with a valid certificate"
	fi
}

# The ports are checked when asked for by name, or when this bundle runs a mail-gateway service
# (whatever Compose profile turns it on).
check_gateway=0
if [ "$skip_gateway" -eq 0 ]; then
	if [ "$gateway_only" -eq 1 ] || [ -n "$imap_host$smtp_host" ]; then
		check_gateway=1
	elif [ -n "$(compose ps --quiet --status running mail-gateway 2>/dev/null)" ]; then
		check_gateway=1
	fi
fi
if [ "$check_gateway" -eq 1 ]; then
	command -v openssl >/dev/null 2>&1 || die "openssl is required to check the mail app ports (or pass --skip-gateway)"
	default_host="$(env_value ZMAIL_MAIL_HOST)"
	imap_host="${imap_host:-$default_host}"
	smtp_host="${smtp_host:-$default_host}"
	if [ -z "$imap_host" ] || [ -z "$smtp_host" ]; then
		echo "FAIL  mail apps: no host to check: set ZMAIL_MAIL_HOST in .env, or pass --mail-host (or --imap-host and --smtp-host)"
		failures=$((failures + 1))
	else
		work="$(mktemp -d)"
		trap 'cleanup; rm -rf "$work"' EXIT
		imap_port="$(env_value ZMAIL_IMAP_PORT)"
		smtps_port="$(env_value ZMAIL_SMTPS_PORT)"
		submission_port="$(env_value ZMAIL_SUBMISSION_PORT)"
		gateway_port "IMAP" "$imap_host" "${imap_port:-993}"
		gateway_port "SMTP" "$smtp_host" "${smtps_port:-465}"
		gateway_port "SMTP submission (STARTTLS)" "$smtp_host" "${submission_port:-587}" -starttls smtp
	fi
fi

if [ "$failures" -eq 0 ]; then
	echo "all checks passed"
	exit 0
fi
echo "mail check failed"
exit 1
