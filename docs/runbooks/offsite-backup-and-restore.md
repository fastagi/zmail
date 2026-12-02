# Offsite Backup and Restore

Operational runbook for Zmail's client-side encrypted offsite backups to S3-compatible object
storage (Cloudflare R2, AWS S3, MinIO, Backblaze B2, and similar). Use this document to enable
scheduled offsite backups, check backup health, run non-destructive verification drills, and
restore an instance into a fresh PostgreSQL database.

Self-host Compose deployment files live in
[deploy/self-host/README.md](../../deploy/self-host/README.md#backups); general API deployment
settings are described in [api/docs/DEPLOYMENT.md](../../api/docs/DEPLOYMENT.md).

## Overview and Security Model

Each offsite backup captures:

- **PostgreSQL database**: a `pg_dump --format=custom` archive covering the full Zmail schema and
  data, including `mail_attachments`, mailboxes, messages, threads, users, organizations, webhooks,
  and settings.
- **Optional filesystem attachments**: when `BACKUP_ATTACHMENTS_DIR` is set, the local attachment or
  object-storage directory is archived alongside the database dump.
- **Manifest and integrity checksums**: a manifest recording the backup ID, timestamp, trigger,
  PostgreSQL dump metadata, and SHA-256 checksums for every artifact.

What is **not** uploaded to the backup bucket:

- `deploy/self-host/.env` and `deploy/self-host/postgres-tls/` are never placed in the S3 backup
  bucket. Store them in a separate secrets vault or password manager alongside
  `BACKUP_ENCRYPTION_KEY`.

### Client-Side Encryption and Key Custody

- Every database dump and attachment archive is encrypted client-side with **AES-256-GCM** using a
  key derived from `BACKUP_ENCRYPTION_KEY` before leaving the Zmail host. The object storage
  provider never receives plaintext dumps or mail contents.
- `BACKUP_ENCRYPTION_KEY` must be at least 32 characters. Generate it with a CSPRNG:

  ```bash
  openssl rand -hex 32
  ```

- **Key custody rules:**
  - Store a copy of `BACKUP_ENCRYPTION_KEY` outside the Zmail server (for example, in an offline
    recovery kit or an independent secrets manager).
  - **Never** store `BACKUP_ENCRYPTION_KEY` in the same S3 bucket as the encrypted backups.
  - **Never** log, commit, or pass `BACKUP_ENCRYPTION_KEY` on a command line.
  - Changing `BACKUP_ENCRYPTION_KEY` prevents decrypting older backups unless you keep the previous
    key recorded with the date of rotation.
- In production, `BACKUP_ENDPOINT` must use `https://`. Plain `http://` endpoints are refused.
- After every successful backup, Zmail prunes expired snapshots using the configured retention
  window (`BACKUP_RETENTION_DAILY` daily snapshots plus `BACKUP_RETENTION_WEEKLY` weekly snapshots).

## Configuration Reference

| Variable | Default | Required when enabled | Purpose |
|---|---|---|---|
| `BACKUP_ENABLED` | `false` | Yes (`true`) | Enables offsite backups and operator status reporting |
| `BACKUP_ENDPOINT` | empty | Yes | S3-compatible endpoint URL (`https://` required in production) |
| `BACKUP_REGION` | `auto` | No | S3 signing region (`auto` for Cloudflare R2, or AWS region such as `us-east-1`) |
| `BACKUP_BUCKET` | empty | Yes | Target S3 bucket name |
| `BACKUP_PREFIX` | `zmail-backups` | No | Object key prefix inside the bucket |
| `BACKUP_ACCESS_KEY_ID` | empty | Yes (secret) | Bucket-scoped S3 access key ID (`GetObject`, `PutObject`, `ListBucket`, `DeleteObject`) |
| `BACKUP_SECRET_ACCESS_KEY` | empty | Yes (secret) | Bucket-scoped S3 secret access key |
| `BACKUP_ENCRYPTION_KEY` | empty | Yes (secret) | Client-side AES-256-GCM encryption secret (minimum 32 characters) |
| `BACKUP_ATTACHMENTS_DIR` | empty | No | Optional local filesystem attachment directory to archive alongside PostgreSQL |
| `BACKUP_RETENTION_DAILY` | `7` | No | Number of daily snapshots to retain |
| `BACKUP_RETENTION_WEEKLY` | `4` | No | Number of weekly snapshots to retain |
| `BACKUP_SCHEDULE_INTERVAL` | `24h` | No | Interval used by `backup:work` between scheduled runs |
| `BACKUP_REQUEST_TIMEOUT` | `5m` | No | Per-request timeout for S3 uploads, downloads, and deletes |

## Enabling Scheduled Offsite Backups

Choose one scheduler per Zmail instance so two schedulers do not run overlapping backups.

### Option A: Self-Host Docker Compose (`backup-worker`)

The self-host bundle in [deploy/self-host/compose.yaml](../../deploy/self-host/compose.yaml) ships a
`backup-worker` service built from
[deploy/self-host/Dockerfile.backup](../../deploy/self-host/Dockerfile.backup). That image pairs
`/app/fastbuild` with the digest-pinned `postgres:16` client tools (`pg_dump` and `pg_restore`)
without adding shells or database tools to the API runtime image.

1. Edit `deploy/self-host/.env`:
   - Set `BACKUP_ENABLED=true`.
   - Set `BACKUP_ENDPOINT`, `BACKUP_REGION`, `BACKUP_BUCKET`, `BACKUP_PREFIX`,
     `BACKUP_ACCESS_KEY_ID`, `BACKUP_SECRET_ACCESS_KEY`, and `BACKUP_ENCRYPTION_KEY`.
   - Add `backup` to `COMPOSE_PROFILES` (for example `COMPOSE_PROFILES=backup`, or
     `COMPOSE_PROFILES=external-mail,backup` if mail connectors are also enabled).
2. Build the backup worker image and apply the configuration:

   ```bash
   cd deploy/self-host
   docker compose --profile backup build backup-worker
   docker compose up -d --wait
   ```

3. Confirm the worker started cleanly:

   ```bash
   docker compose --profile backup logs --tail=30 backup-worker
   ```

4. Run one immediate manual backup to verify credentials, encryption, and upload end to end:

   ```bash
   docker compose --profile backup run --rm --no-deps backup-worker \
     backup:run --trigger=manual --json
   ```

### Option B: Host Cron (`backup.sh` or Direct CLI)

If you prefer host cron instead of a long-running `backup-worker` container, leave `backup` out of
`COMPOSE_PROFILES`, keep `BACKUP_ENABLED=true` in `deploy/self-host/.env`, build the backup image
once (`docker compose --profile backup build backup-worker`), and schedule
[deploy/self-host/backup.sh](../../deploy/self-host/backup.sh):

```sh
30 3 * * * ZMAIL_BACKUP_TRIGGER=scheduled /opt/zmail/src/deploy/self-host/backup.sh >> /var/log/zmail-backup.log 2>&1
```

When `.env` sets `BACKUP_ENABLED=true`, `backup.sh` creates the local `pg_dump` and secrets archive
first, then runs `backup-worker backup:run --trigger=scheduled` to upload the encrypted offsite
snapshot and prune old snapshots.

On non-Compose hosts with `pg_dump` and `fastbuild` installed directly, schedule either:

```sh
30 3 * * * /usr/local/bin/fastbuild backup:run --trigger=scheduled >> /var/log/zmail-backup.log 2>&1
```

or run one scheduled cycle via `fastbuild backup:work --once`.

### Option C: Kubernetes CronJob

For Kubernetes deployments, build and push the backup image from
[deploy/self-host/Dockerfile.backup](../../deploy/self-host/Dockerfile.backup) (build context `api/`)
and run `backup:run --trigger=scheduled` as a `CronJob`:

```yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: zmail-offsite-backup
spec:
  schedule: "30 3 * * *"
  concurrencyPolicy: Forbid
  successfulJobsHistoryLimit: 3
  failedJobsHistoryLimit: 3
  jobTemplate:
    spec:
      backoffLimit: 1
      template:
        spec:
          restartPolicy: Never
          securityContext:
            runAsNonRoot: true
            seccompProfile:
              type: RuntimeDefault
          containers:
            - name: backup
              image: registry.example.com/zmail-backup:<digest-or-tag>
              args: ["backup:run", "--trigger=scheduled"]
              envFrom:
                - secretRef:
                    name: zmail-backup-env
              securityContext:
                allowPrivilegeEscalation: false
                readOnlyRootFilesystem: true
                capabilities:
                  drop: ["ALL"]
              volumeMounts:
                - name: tmp
                  mountPath: /tmp
          volumes:
            - name: tmp
              emptyDir: {}
```

Keep `zmail-backup-env` in an external secrets store (not in Git) and scope its database user to
read-only table/sequence access plus inserts/updates on the backup run history table (the same
privileges as `zmail_app`).

## Checking Backup Status

Inspect offsite backup health through any of three surfaces:

1. **Admin Console**: sign in as an operator with `operator:manage` permission and open
   `/console/backups`. Confirm the latest backup status, timestamp, duration, artifact size,
   retention counts, and that no recent run failed.
2. **Operator HTTP API**: call `GET /v1/operator/backups` with an authenticated operator session
   cookie (`__Host-fastbuild_operator` in production, `fastbuild_operator` outside production) that
   holds `operator:manage`:

   ```bash
   curl -fsS -H "Cookie: __Host-fastbuild_operator=<operator-session-cookie>" \
     https://<host>/v1/operator/backups
   ```

   For unattended shell checks without an operator browser session cookie, prefer `backup:list`
   below or open `/console/backups` in the Admin Console.

3. **CLI (`backup:list`)**:
   - Self-host Compose:

     ```bash
     cd deploy/self-host
     docker compose --profile backup run --rm --no-deps backup-worker backup:list --json
     ```

   - Direct CLI:

     ```bash
     /app/fastbuild backup:list --json
     ```

## Verification Drill (`--verify-only`)

Run a non-destructive verification drill after first setup, monthly on a recurring schedule, and
before any major upgrade or database migration. `--verify-only` downloads the chosen backup from
object storage, decrypts it with `BACKUP_ENCRYPTION_KEY`, checks SHA-256 checksums against the
manifest, and validates the archive with `pg_restore --list` without touching PostgreSQL.

- **Self-host Compose:**

  ```bash
  cd deploy/self-host
  ./restore.sh --backup-id latest --verify-only
  ```

- **Direct CLI:**

  ```bash
  ./deploy/self-host/restore.sh --direct --backup-id latest --verify-only
  # or directly:
  /app/fastbuild backup:restore --backup-id=latest --verify-only --json
  ```

To verify a specific snapshot instead of `latest`, pass `--backup-id <id>` from `backup:list`.

## Restoring into a Fresh PostgreSQL Database

A restore replaces the contents of the target database. Always run `--verify-only` first so a bad
key, corrupted object, or missing backup is caught before stopping services or modifying data.

### Prerequisites

- A fresh server (or a freshly initialized PostgreSQL data volume).
- `deploy/self-host/.env` and `deploy/self-host/postgres-tls/` restored from your separate secrets
  vault (mode `0600` on `.env` and `postgres-tls/server.key`).
- The exact `BACKUP_ENCRYPTION_KEY` that encrypted the backup set in `.env` (or in the shell
  environment for direct CLI restores).
- The target backup ID from `backup:list` (or `latest`).

### Path A: Self-Host Docker Compose (`restore.sh`)

Run all commands in `deploy/self-host/` using
[deploy/self-host/restore.sh](../../deploy/self-host/restore.sh):

1. Build the backup image if this is a brand-new host:

   ```bash
   docker compose --profile backup build backup-worker
   ```

2. Verify the target backup without touching PostgreSQL:

   ```bash
   ./restore.sh --backup-id latest --verify-only
   ```

3. Restore into a fresh empty PostgreSQL database and re-apply Zmail's least-privilege roles
   (`zmail_owner` and `zmail_app` from
   [deploy/self-host/postgres-init/zmail-roles.psql](../../deploy/self-host/postgres-init/zmail-roles.psql)):

   ```bash
   ./restore.sh --backup-id latest --reapply-roles
   ```

   Do **not** pass `--force` on a fresh database restore: omitting `--force` ensures `backup:restore`
   refuses to proceed if `DB_HOST`/`DB_NAME` accidentally points at an existing non-empty database.
   Pass `--force` only when intentionally overwriting a non-empty database.

   If the instance also backed up a local filesystem attachment directory (`BACKUP_ATTACHMENTS_DIR`),
   pass `--attachments-dir <host-path>` (the directory must be writable by uid `70`, the `postgres`
   user inside `backup-worker`; remember to also bind-mount `BACKUP_ATTACHMENTS_DIR` read-only on
   `backup-worker` in `compose.yaml` so scheduled backups can read it).

   `restore.sh` ensures `postgres` is healthy, stops `web`, `api`, and all workers, runs
   `backup:restore` as the bootstrap superuser `zmail` without exposing `POSTGRES_PASSWORD` in
   process arguments, and re-runs `postgres-init/10-zmail-roles.sh` so `zmail_owner` owns every
   restored object and `zmail_app` holds only DML privileges.

4. Start the full stack (runs `migrate` as `zmail_owner`, then starts `api`, workers, and `web`):

   ```bash
   docker compose up -d --wait
   ```

5. Check the instance from outside:

   ```bash
   ./smoke.sh https://<host>
   ```

### Path B: Direct CLI (`fastbuild backup:restore`)

For managed PostgreSQL or non-Compose hosts with `pg_restore` and `fastbuild` installed locally:

1. Create an empty target PostgreSQL database and export `DB_*` (using a role permitted to create
   and drop schema objects) together with `BACKUP_*` in the environment.
2. Verify the snapshot without modifying the database:

   ```bash
   ./deploy/self-host/restore.sh --direct --backup-id latest --verify-only
   ```

3. Restore into the fresh empty database (and optional attachment directory):

   ```bash
   ./deploy/self-host/restore.sh --direct --backup-id latest \
     --attachments-dir /var/lib/zmail/attachments
   ```

   This invokes `fastbuild backup:restore --backup-id=latest --attachments-dir=...`, which succeeds
   on an empty database and refuses a non-empty target database unless `--force` is explicitly
   passed.
4. Apply any pending migrations before starting the API and workers:

   ```bash
   /app/fastbuild migrate --force
   ```

## Post-Restore Verification

Complete all four checks before routing production traffic to a restored instance.

### 1. Table Row Counts

Compare row counts across core tables against your pre-restore metrics or backup metadata:

```bash
docker compose exec -T postgres psql -U zmail -d zmail -c "
SELECT table_name,
       (xpath('/row/cnt/text()',
              query_to_xml(format('SELECT count(*) AS cnt FROM public.%I', table_name),
                           false, true, '')))[1]::text::int AS row_count
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_type = 'BASE TABLE'
ORDER BY table_name;
"
```

Confirm that `users`, `organizations`, `mailboxes`, `mail_messages`, `mail_attachments`, and
`migrations` have the expected counts.

### 2. Attachment Integrity (SHA-256 Checksums)

- **PostgreSQL `mail_attachments`**: confirm rows exist and sample checksums/sizes match expected
  values:

  ```bash
  docker compose exec -T postgres psql -U zmail -d zmail -c "
  SELECT count(*) AS attachment_rows,
         coalesce(sum(size), 0) AS total_bytes
  FROM mail_attachments;
  "
  ```

  Then open a recent message with an attachment in the Web console and confirm the attachment
  downloads and opens cleanly.
- **Filesystem attachments (`BACKUP_ATTACHMENTS_DIR`)**: if local filesystem attachments were
  restored, verify file counts and SHA-256 hashes against the restored directory:

  ```bash
  find /var/lib/zmail/attachments -type f | sort | xargs sha256sum
  ```

  Confirm that the restored files match the checksums recorded in the backup manifest and that
  permissions allow the API process to read them.

### 3. Database Role and Ownership Check (Self-Host Compose)

Confirm every object in schema `public` is owned by `zmail_owner` and neither `zmail_owner` nor
`zmail_app` gained superuser or role-membership privileges:

```bash
docker compose exec -T postgres psql -U zmail -d zmail -c "
SELECT c.oid::regclass AS object_name, pg_get_userbyid(c.relowner) AS owner
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relowner <> 'zmail_owner'::regrole;
"
```

Expect zero rows. If any row is returned, re-run
`docker compose exec -T -u postgres postgres sh /docker-entrypoint-initdb.d/10-zmail-roles.sh`.

### 4. Service Health and Functional Check

- Check `/health/ready` on the API and `./smoke.sh https://<host>`.
- Open `/console/backups` in the Admin Console (or call `GET /v1/operator/backups`) and confirm the
  backup catalog loads.
- Sign in to the Web console as an existing user and confirm mailboxes, threads, and attachments
  render normally.

## Record the Drill Result

Write down, without any key, password, or secret:

- instance, Zmail commit, date, and target backup ID;
- whether `--verify-only` passed and how long it took;
- for a full restore drill: total restore duration, key table row counts, attachment verification
  result, and confirmation that the role ownership check returned zero rows;
- any error text observed and how it was resolved.

## When It Fails

| Symptom | Look at |
|---|---|
| Startup or `backup:run` refuses `BACKUP_ENCRYPTION_KEY` | Key must be at least 32 characters; generate with `openssl rand -hex 32` |
| Production rejects `BACKUP_ENDPOINT` | `BACKUP_ENDPOINT` must start with `https://` when `APP_ENV=production` |
| Decrypt fails / AES-256-GCM authentication tag mismatch | Wrong `BACKUP_ENCRYPTION_KEY` (check key rotation history) or corrupted object in S3 |
| S3 returns `403 Forbidden` or `SignatureDoesNotMatch` | `BACKUP_ACCESS_KEY_ID` / `BACKUP_SECRET_ACCESS_KEY`, `BACKUP_REGION` (`auto` for R2), bucket permissions, or host clock skew |
| `backup-worker` does not start on `docker compose up -d` | `COMPOSE_PROFILES` in `.env` does not include `backup` (e.g. `COMPOSE_PROFILES=backup` or `external-mail,backup`) |
| `pg_dump` or `pg_restore` not found in `--direct` mode | Install PostgreSQL 16 client tools matching the server major version, or run via Compose `backup-worker` |
| Restore succeeds, then `migrate` or `api` fails with `permission denied` | Restored objects are still owned by `zmail`; re-run `./restore.sh` with `--reapply-roles` or run `10-zmail-roles.sh` |
| Backup fails with timeout or `no space left on device` | Increase `BACKUP_REQUEST_TIMEOUT` (default `5m`) and check `/tmp` tmpfs / `ZMAIL_BACKUP_MEMORY` sizing on `backup-worker` |
| Expired backups are not deleted after runs | Check `BACKUP_RETENTION_DAILY` / `BACKUP_RETENTION_WEEKLY`, bucket `s3:DeleteObject` permission, and S3 Object Lock rules |
