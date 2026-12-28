#!/bin/sh
# Puts a TLS certificate where the mail-gateway service reads it (mail-tls/ in this directory):
#
#   sudo ./install-mail-cert.sh /etc/letsencrypt/live/mail.example.com/fullchain.pem \
#                               /etc/letsencrypt/live/mail.example.com/privkey.pem
#
# The gateway runs as the image's unprivileged user and cannot read a key that only root may
# read, so this copies the pair and hands the copies to that user. It checks first that the key
# belongs to the certificate and that the certificate covers ZMAIL_MAIL_HOST from .env. Each file
# is replaced atomically and the gateway picks a renewed pair up within a minute, without a
# restart: run this again after every renewal (a certbot --deploy-hook, or a weekly cron job when
# the reverse proxy renews the certificate). Needs root to change the owner.
set -eu

PROGRAM="install-mail-cert.sh"
# The nonroot user of the API image (gcr.io/distroless/static-debian12:nonroot).
gateway_uid=65532

die() {
	echo "$PROGRAM: $*" >&2
	exit 1
}

[ "$#" -eq 2 ] || die "usage: $PROGRAM <certificate chain .pem> <private key .pem>"
cert="$1"
key="$2"
dir="$(cd "$(dirname "$0")" && pwd)"
tls_dir="$dir/mail-tls"

command -v openssl >/dev/null 2>&1 || die "openssl is required"
[ -r "$cert" ] || die "cannot read the certificate: $cert"
[ -r "$key" ] || die "cannot read the private key: $key"

cert_public="$(openssl x509 -in "$cert" -noout -pubkey 2>/dev/null | openssl pkey -pubin -outform DER 2>/dev/null | openssl dgst -sha256)" ||
	die "not a PEM certificate: $cert"
key_public="$(openssl pkey -in "$key" -pubout -outform DER 2>/dev/null | openssl dgst -sha256)" ||
	die "not a PEM private key: $key"
[ "$cert_public" = "$key_public" ] || die "the private key does not belong to the certificate"

openssl x509 -in "$cert" -noout -checkend 0 >/dev/null 2>&1 || die "the certificate has expired"

host=""
if [ -f "$dir/.env" ]; then
	host="$(sed -n 's/^[[:space:]]*ZMAIL_MAIL_HOST=//p' "$dir/.env" | tail -n 1 | sed 's/[[:space:]]*$//; s/^"\(.*\)"$/\1/')"
fi
if [ -n "$host" ]; then
	openssl x509 -in "$cert" -noout -checkhost "$host" 2>/dev/null | grep -q "does match" ||
		die "the certificate does not cover ZMAIL_MAIL_HOST ($host): mail apps would refuse it"
else
	echo "$PROGRAM: ZMAIL_MAIL_HOST is not set in $dir/.env; the host name was not checked" >&2
fi

umask 077
mkdir -p "$tls_dir"
chmod 0755 "$tls_dir"

install_file() {
	tmp="$tls_dir/.$2.tmp.$$"
	cp "$1" "$tmp"
	chmod "$3" "$tmp"
	chown "$gateway_uid" "$tmp" 2>/dev/null || {
		rm -f "$tmp"
		die "cannot hand the files to uid $gateway_uid: run this as root (sudo)"
	}
	mv "$tmp" "$tls_dir/$2"
}
install_file "$cert" fullchain.pem 0444
install_file "$key" privkey.pem 0400

echo "installed the certificate in $tls_dir/ (valid until $(openssl x509 -in "$cert" -noout -enddate | cut -d= -f2))"
