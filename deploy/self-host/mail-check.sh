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
# When the mail-gateway profile is on (COMPOSE_PROFILES in .env) it also checks, from this
# server, that the IMAP and SMTP ports answer with a certificate valid for ZMAIL_MAIL_HOST.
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
	echo "usage: $PROGRAM <email> [--mailbox <address>] [--organization <id, slug, or name>] [--timeout <seconds>] [--password-file <file>] [--skip-gateway]" >&2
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
	-h | --help) usage ;;
	-*) usage ;;
	*)
		[ -z "$email" ] || usage
		email="$1"
		shift
		;;
	esac
done
[ -n "$email" ] || usage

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

failures=0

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

# Reads one plain KEY=value from .env without sourcing it.
env_value() {
	sed -n "s/^[[:space:]]*$1=//p" "$dir/.env" | tail -n 1 | sed 's/[[:space:]]*$//; s/^"\(.*\)"$/\1/'
}

gateway_port() {
	label="$1"
	port="$2"
	shift 2
	if openssl s_client -connect "$mail_host:$port" -servername "$mail_host" \
		-verify_return_error -verify_hostname "$mail_host" "$@" </dev/null >/dev/null 2>"$work/tls.err"; then
		echo "ok    mail apps: $label answers on $mail_host:$port with a valid certificate"
	else
		echo "FAIL  mail apps: $label on $mail_host:$port: $(grep -i -m 1 -E 'verif|error|refused|timed out|errno' "$work/tls.err" || echo 'no TLS session')"
		failures=$((failures + 1))
	fi
}

case ",$(env_value COMPOSE_PROFILES)," in
*,mail-gateway,*)
	if [ "$skip_gateway" -eq 0 ]; then
		command -v openssl >/dev/null 2>&1 || die "openssl is required to check the mail-gateway ports (or pass --skip-gateway)"
		mail_host="$(env_value ZMAIL_MAIL_HOST)"
		if [ -z "$mail_host" ]; then
			echo "FAIL  mail apps: ZMAIL_MAIL_HOST is not set in .env"
			failures=$((failures + 1))
		else
			work="$(mktemp -d)"
			trap 'cleanup; rm -rf "$work"' EXIT
			imap_port="$(env_value ZMAIL_IMAP_PORT)"
			smtps_port="$(env_value ZMAIL_SMTPS_PORT)"
			submission_port="$(env_value ZMAIL_SUBMISSION_PORT)"
			gateway_port "IMAP" "${imap_port:-993}"
			gateway_port "SMTP" "${smtps_port:-465}"
			gateway_port "SMTP submission (STARTTLS)" "${submission_port:-587}" -starttls smtp
		fi
	fi
	;;
esac

if [ "$failures" -eq 0 ]; then
	echo "all checks passed"
	exit 0
fi
echo "mail check failed"
exit 1
