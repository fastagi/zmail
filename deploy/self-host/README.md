# Self-Hosting Zmail

Runs Zmail on one Linux server with Docker Compose: PostgreSQL, the API, the webhook, broadcast,
and mail zone workers (plus the optional mail connector and offsite backup workers), and the Web
console. A reverse proxy on the host terminates TLS.

## Install

1. Point a host name at the server, for example `zmail.example.com`.
2. Create the configuration once:

   ```bash
   ./init-env.sh https://zmail.example.com
   ```

   It writes `.env` (mode 0600) with random secrets and `postgres-tls/` with the database
   certificate. On a terminal it also asks for the mail domain, the outbound provider
   (`cloudflare` or `ses`), and that provider's credentials (a Cloudflare account ID and an API
   token with Email Sending permission, or an AWS Region and access key), and writes them to
   `.env`; secrets are typed without echo. `--mail-domain <domain>` and `--provider <name>` answer
   the first two up front, `--no-prompt` asks nothing, and an empty answer leaves the value to
   set in `.env` later. For an Amazon SES sender, see
   [Amazon SES outbound](#amazon-ses-outbound). Then check it:

   ```bash
   ./check-env.sh
   ```

   It reads `.env` without contacting anything and lists what would stop the stack from starting
   or leave a feature half on: placeholders left in, a provider without its credentials, a
   Compose profile without what it needs, secrets that are too short. `FAIL` lines must be fixed;
   `warn` lines start but probably do not do what was meant. Run it again after every change to
   `.env`.
3. Build and start:

   ```bash
   docker compose build
   docker compose up -d --wait
   ```

   Every `up` runs the `migrate` job before the API starts.
4. Add the site from `Caddyfile.example` to the host's Caddy, run `caddy validate`, and reload
   it. Some older Caddy builds (2.6.2 among them) can crash during a reload and take every site
   on the host down; if `systemctl reload caddy` fails, run `systemctl restart caddy` at once
   and check the other sites.
5. Create the first account and its organization. Public sign-up stays closed
   (`AUTH_REGISTRATION_ENABLED=false`):

   ```bash
   ./create-user.sh owner@example.com --organization "Acme"
   ```

6. Check the instance from outside:

   ```bash
   ./smoke.sh https://zmail.example.com
   ```

7. Once the [mail edge](#mail-edge) is in place and the account has a mailbox, prove that mail
   really goes out and comes back:

   ```bash
   ./mail-check.sh owner@example.com
   ```

## Mail Edge

Inbound mail and delivery events arrive from the Cloudflare Email Worker in
[`deploy/cloudflare/email-worker`](../cloudflare/email-worker/README.md). Set its secret
`MAILBOX_INBOUND_SECRET` to the value in `.env`, and its `MAILBOX_INBOUND_URL` to
`https://<host>/v1/inbound-mail-messages`.

## Checking Real Mail

`smoke.sh` checks the instance's HTTP surface and sends nothing. `mail-check.sh` signs in as an
account (the password is asked for, or read from `--password-file`), sends one message from one of
its mailboxes to that mailbox's own address, and waits up to 180 seconds for it to arrive. The
message leaves through the outbound provider and returns through the domain's MX and the Email
Worker, so a pass covers both directions:

```text
ok    signed in as owner@example.com
ok    using owner@mail.example.com in "Acme"
ok    outbound: the provider accepted the message (HTTP 201)
ok    inbound: the message came back after 9 s
all checks passed
```

A failure names the half that broke and what to look at. `--mailbox <address>` picks the mailbox,
`--organization <id, slug, or name>` the organization, and `--timeout <seconds>` the wait. The
sent and received copies stay in the mailbox, and the send counts against the organization's
daily limit. Run it after the install, after every upgrade, and after changing the provider, the
Worker, or DNS. While a `mail-gateway` service is running it also checks the mail app ports
(below). `--gateway-only` checks just those ports and needs no account or password, and
`--mail-host <host>` (or `--imap-host` and `--smtp-host`) names the host when it is not
`ZMAIL_MAIL_HOST`:

```bash
./mail-check.sh --gateway-only --imap-host imap.example.com --smtp-host smtp.example.com
```

## Mail Apps

Members can read and send their Zmail mail from Outlook, Apple Mail, Thunderbird, and phone mail
apps through the `mail-gateway` service: IMAP on 993, SMTP on 465 (TLS) and 587 (STARTTLS). They
sign in with a mail client password made under **Account → Apps** in the console, never with
their account password. It is off by default. To turn it on:

1. Pick the host name mail apps will use. `init-env.sh` sets `ZMAIL_MAIL_HOST` to the console's
   host; change it in `.env` to use another name (for example `mail.example.com`), and point that
   name at this server.
2. Set `MAIL_APP_PASSWORD_PEPPER` in `.env` (`init-env.sh` leaves a generated one commented out;
   on an older `.env` add one with `openssl rand -hex 32`). It keys the hash of every mail client
   password: back it up with `.env` and never change it afterwards.
3. Install a certificate that covers `ZMAIL_MAIL_HOST`. The gateway terminates TLS itself, so the
   reverse proxy's certificate is not used automatically:

   ```bash
   sudo ./install-mail-cert.sh <fullchain.pem> <privkey.pem>
   ```

   The script checks that the pair matches and covers the host, and copies it into `mail-tls/`
   for the gateway's unprivileged user. Run it again after every renewal (a certbot
   `--deploy-hook`, or a weekly cron job); the gateway picks the new pair up within a minute
   without a restart. When `ZMAIL_MAIL_HOST` is the console's host, Caddy already holds a
   certificate for it under its data directory
   (`certificates/acme-v02.api.letsencrypt.org-directory/<host>/<host>.crt` and `.key`).
4. Open TCP 993, 465, and 587 on the server's firewall. Unlike the API and the console, these
   ports are published on every interface. `ZMAIL_IMAP_PORT`, `ZMAIL_SMTPS_PORT`, and
   `ZMAIL_SUBMISSION_PORT` change them, and the console shows members the same values.
5. Add `mail-gateway` to `COMPOSE_PROFILES` in `.env` (comma-separated with other profiles, for
   example `COMPOSE_PROFILES=mail-gateway,backup`) and apply:

   ```bash
   docker compose up -d --wait
   ./mail-check.sh owner@example.com
   ```

   `mail-check.sh` now also verifies that each port answers with a certificate valid for
   `ZMAIL_MAIL_HOST`.

Mail a member sends from an app goes through the same outbound provider, send limits, and audit
as the console. An owner or admin can switch mail app access off for the organization or grant it
per member. `ZMAIL_GATEWAY_MEMORY` (default `512m`) and `ZMAIL_GATEWAY_MAX_CONNECTIONS` (default
`1000`) size the service. See `MAIL_GATEWAY_*` in
[`api/docs/CONFIGURATION.md`](../../api/docs/CONFIGURATION.md).

## Amazon SES Outbound

Verify every sender domain in the AWS Region you plan to use and configure DKIM. Use AWS API
credentials with `ses:SendEmail` permission for those identities. The SES sandbox limits delivery
to verified destinations and the SES mailbox simulator. Request production access in that Region
for other recipients. See the [AWS sending setup guide](https://docs.aws.amazon.com/ses/latest/dg/getting-started-sending.html).

Add these values to your existing `.env`, or fill in the fields generated by `init-env.sh`:

```dotenv
MAILBOX_PROVIDER=ses
MAILBOX_SES_REGION=us-east-1
MAILBOX_SES_ACCESS_KEY_ID=<aws-access-key-id>
MAILBOX_SES_SECRET_ACCESS_KEY=<aws-secret-access-key>
```

Set `MAILBOX_SES_SESSION_TOKEN` when using temporary AWS credentials. With `MAILBOX_PROVIDER=ses`,
SES is the default for Zmail-hosted mailbox sends, including scheduled sends, broadcasts, and
programmatic and transactional sends when enabled. A domain bound to its own Cloudflare account
still uses that account unless the organization explicitly selects SES. `MAIL_PROVIDER` separately
controls system mail such as password resets and invitations. Leave `MAIL_FROM` empty if you are
running without Cloudflare credentials and do not have a system mail provider configured.

Deployments using Cloudflare custom-domain setup keep `MAILBOX_PROVIDER=cloudflare` and set the same
`MAILBOX_SES_*` credentials. With the operator starter enabled, select **Amazon SES** for an
organization in the Admin Console to send directly through SES, or choose **Cloudflare with SES
failover** to use SES on explicit Cloudflare quota/rate-limit rejections or 5xx responses. Select
**Rotate Cloudflare and Amazon SES** to alternate the first provider for each new send and try the
other provider on a confirmed channel failure. Verify the sender domain with both providers for
rotation or failover. Apply the database migration and update the API, mail workers, and Admin
Console before enabling rotation. See the [operator contract](../../contracts/OPERATORS.md#organization-controls).

For delivery, bounce, and complaint events, set `MAILBOX_SES_CONFIGURATION_SET` and
`MAILBOX_SES_SNS_TOPIC_ARN`. Configure the SES event destination to publish to that SNS topic, then
subscribe the public HTTPS endpoint `https://<host>/v1/mail-delivery-events/ses` with SNS raw message
delivery disabled so Zmail can verify the signed SNS envelope. See the
[AWS SNS event destination guide](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-add-event-destination-sns.html).

Apply changes with `docker compose up -d --wait`. Test by sending from a verified Zmail mailbox to a
destination allowed by the SES account.

## Organization Domains

To let organizations connect their own domains, set in `.env`:

- `MAILBOX_CUSTOM_DOMAINS_ENABLED=true`
- `MAILBOX_CLOUDFLARE_EMAIL_WORKER` to the name of the Email Worker above.
- A `MAILBOX_CLOUDFLARE_API_TOKEN` that also has **Account → Zone: Edit**, DNS Edit, Zone
  Settings Edit, Email Routing Rules Edit, and Email Sending Edit, with zone resources set to all
  zones of the account.
- Optionally `MAILBOX_MAX_ZONES_PER_ORGANIZATION`, the managed zones one organization may create
  (default 3, at most 20).

Then run `docker compose up -d --wait` again.

A domain whose DNS is not in the Cloudflare account yet gets a managed zone: Zmail adds the apex to
the account, imports its records, and shows the organization the two Cloudflare name servers to set
at its registrar. The `mail-zone-worker` service (`mail:zone:work --batch=100 --poll=10m`) checks
pending zones every 10 minutes, sets their domains up once Cloudflare sees the delegation, and
removes zones still pending after 14 days. Zone: Edit is what lets Zmail create and delete those
zones, and a token scoped to named zones cannot reach the new ones.

Any owner or admin on the instance can also connect any domain in a zone the operator added to the
account, so keep zones organizations must not use in another Cloudflare account. See the Domains
and Managed Zones sections of [`contracts/MAILBOXES.md`](../../contracts/MAILBOXES.md), and
[`docs/runbooks/self-serve-domain-acceptance.md`](../../docs/runbooks/self-serve-domain-acceptance.md)
for a real end-to-end check, including the steps for installs that predate managed zones.

## Mail Connectors

Members can bind their own Gmail, Outlook, or IMAP accounts read-only (External Mailboxes in
[`contracts/MAILBOXES.md`](../../contracts/MAILBOXES.md)). It is off by default. To turn it on, set
in `.env`:

- `EXTERNAL_MAIL_PROVIDERS`, a comma list of `gmail`, `outlook`, and `imap`.
- `MAILBOX_SECRET_ENCRYPTION_KEY`, at least 32 characters (for example `openssl rand -hex 32`). It
  seals the stored grants and passwords: back it up with `.env` and never change it while
  connections exist.
- For `gmail` or `outlook`: `EXTERNAL_MAIL_REDIRECT_URL` set to
  `https://<host>/console/mailboxes/connected/callback`, and the provider's OAuth client
  (`EXTERNAL_MAIL_GMAIL_CLIENT_ID` and `EXTERNAL_MAIL_GMAIL_CLIENT_SECRET`, or
  `EXTERNAL_MAIL_OUTLOOK_CLIENT_ID`, `EXTERNAL_MAIL_OUTLOOK_CLIENT_SECRET`, and optionally
  `EXTERNAL_MAIL_OUTLOOK_TENANT`).
- `COMPOSE_PROFILES=external-mail`, which starts the `external-mail-worker` service
  (`mail:external:sync --batch=20 --poll=30s`). Without it accounts bind but are never synced.

Then run `docker compose up -d --wait` again. Copies of a disconnected account are deleted by
`broadcast-worker` once `EXTERNAL_MAIL_REVOKED_RETENTION` (default `720h`) has passed, whether or
not connectors are on.

## Sign in with Google

To offer "Continue with Google" on the sign-in and sign-up pages, create an OAuth client of type
"Web application" in Google Cloud Console, add `https://<host>/api/auth/google/callback` as an
authorized redirect URI, and set `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` in
`.env`. With registration closed (the default here), only people who already have an account (same
email) can use it. See "Sign in with Google" in
[`contracts/AUTHENTICATION.md`](../../contracts/AUTHENTICATION.md).

## Backups

### Local Disk Backups

`backup.sh` writes a `pg_dump` archive of the database, checked with `pg_restore --list`, and a
tarball of `.env` and `postgres-tls/` to `/opt/zmail/backups` (root only), and deletes files older
than 14 days. Schedule it once a day:

```sh
(crontab -l 2>/dev/null; echo "30 19 * * * ZMAIL_BACKUP_TRIGGER=scheduled $PWD/backup.sh >> /var/log/zmail-backup.log 2>&1") | crontab -
```

`ZMAIL_BACKUP_DIR` and `ZMAIL_BACKUP_KEEP_DAYS` change the place and the retention. Copy the files
off the server too: a backup on the same disk does not survive the disk.

To restore from a local dump, unpack the secrets archive into this directory, start only `postgres`,
and load the dump:

```sh
tar -xzf /opt/zmail/backups/zmail-secrets-<time>.tar.gz
docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore -U zmail -d zmail --clean --if-exists < /opt/zmail/backups/zmail-<time>.dump
docker compose up -d --wait
```

### Offsite Encrypted S3 Backups

Zmail can also push client-side AES-256-GCM encrypted backups (PostgreSQL dump including
`mail_attachments`, plus optional local attachment directories) to any S3-compatible bucket
(Cloudflare R2, AWS S3, MinIO, etc.) and prune expired snapshots by daily/weekly retention.

To turn it on, set in `.env`:

- `BACKUP_ENABLED=true`
- `BACKUP_ENDPOINT` (`https://` required in production), `BACKUP_REGION` (default `auto`),
  `BACKUP_BUCKET`, and optionally `BACKUP_PREFIX` (default `zmail-backups`).
- `BACKUP_ACCESS_KEY_ID` and `BACKUP_SECRET_ACCESS_KEY` for a bucket-scoped credential.
- `BACKUP_ENCRYPTION_KEY`, at least 32 characters (generate with `openssl rand -hex 32`). Keep a
  copy outside this server and **never** store it in the backup bucket: without it, encrypted
  backups cannot be decrypted.
- Optionally `BACKUP_ATTACHMENTS_DIR` (if set in Compose, add a matching read-only bind mount on
  `backup-worker` in `compose.yaml` so the container can read it; an explicit directory that does
  not exist fails the backup rather than silently archiving zero files), `BACKUP_RETENTION_DAILY`
  (default `7`), `BACKUP_RETENTION_WEEKLY` (default `4`), `BACKUP_SCHEDULE_INTERVAL` (default
  `24h`), and `BACKUP_REQUEST_TIMEOUT` (default `5m`).
- `COMPOSE_PROFILES=backup` (or comma-separated with other profiles, for example
  `COMPOSE_PROFILES=external-mail,backup`) to run the scheduled `backup-worker` service
  (`backup:work`).

Build the backup worker image and apply the configuration:

```bash
docker compose --profile backup build backup-worker
docker compose up -d --wait
```

When `.env` has `BACKUP_ENABLED=true`, `backup.sh` also runs `backup-worker backup:run` after the
local disk dump so host-cron backups push encrypted offsite snapshots too. Check backup health in
the Admin Console at `/console/backups`, via `GET /v1/operator/backups` (`operator:manage`), or
from the shell:

```bash
docker compose --profile backup run --rm --no-deps backup-worker backup:list --json
```

To verify or restore an offsite backup into a fresh PostgreSQL database (omit `--force` for a fresh
empty database; pass `--force` only to overwrite an existing non-empty database):

```bash
./restore.sh --backup-id latest --verify-only
./restore.sh --backup-id latest --reapply-roles
docker compose up -d --wait
```

See [`docs/runbooks/offsite-backup-and-restore.md`](../../docs/runbooks/offsite-backup-and-restore.md)
for key custody, Kubernetes CronJob scheduling, full restore procedures, post-restore verification,
and troubleshooting.

## Secrets

`.env` and `postgres-tls/` cannot be regenerated: back them up together with the database. A new
`MAILBOX_INBOUND_SECRET` must also be set on the Email Worker, and changing
`MAILBOX_INBOUND_SECRET` invalidates every unsubscribe link already sent.

## Database Roles

`zmail` is the image's bootstrap superuser, for administration only. The `migrate` job connects as
`zmail_owner`, which owns the schema. The API and the workers connect as `zmail_app`, which owns
nothing and can only read and write rows.

## Upgrade

```bash
git pull
sudo ./upgrade.sh
```

`upgrade.sh` checks `.env` (`check-env.sh`), takes a backup (`backup.sh`), keeps the running
images as `:previous`, builds, starts (the `migrate` job runs first), and then runs `smoke.sh`
and, while the mail gateway runs, the mail app port check. It stops at the first step that fails
and says whether the running instance was touched. Nothing is changed before the backup has
succeeded.

If the new version misbehaves:

```bash
sudo ./upgrade.sh --rollback
```

That restarts on the `:previous` images without building. It does not undo database migrations:
the previous version then runs on the newer schema, which works when a migration only added
things. When it does not, restore the backup taken at the start of the upgrade (see
[Backups](#backups)). Each upgrade replaces `:previous` with whatever was running, so roll back
before trying a failed upgrade again. Afterwards run `./mail-check.sh <account email>` to prove that mail still
goes out and comes back.
