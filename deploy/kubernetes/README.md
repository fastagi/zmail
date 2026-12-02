# Kubernetes Reference Baseline

A production-shaped [kustomize](https://kustomize.io) baseline for the FastBuild API, its workers and
retention jobs, the Next.js Web application, and the static Admin Console. It is an **example surface**: copy it into the
downstream deployment repository and own it there. FastBuild does not choose a cloud, ingress
controller, secret store, rollout controller, or PostgreSQL provider. Those choices stay with the
downstream team.

The container and runtime contract this baseline encodes is in
[`api/docs/DEPLOYMENT.md`](../../api/docs/DEPLOYMENT.md). Read that first; this README covers only
how the manifests map onto it.

## Layout

| Path | Contents |
|---|---|
| `config/` | `fastbuild-api-config` ConfigMap: non-secret API runtime settings shared by every API pod, worker, and job |
| `base/` | API Deployment + Service + PDB, workflow worker, Web Deployment + Service + PDB, Admin Console Deployment + Service + PDB |
| `migrate/` | Pre-deploy `fastbuild migrate --force` Job, using the same image and configuration |
| `components/maintenance` | Retention CronJobs for authentication sessions and workflow tasks |
| `components/notification` | `notification:work` delivery worker |
| `components/webhook` | `webhook:work` delivery worker and `webhook:prune` retention job |
| `components/asset` | `asset:prune` cleanup job |
| `overlays/example` | Base plus `organization,notification,webhook,operator`, their components, and `OPERATOR_ALLOWED_ORIGINS` for the Admin Console |

Every pod runs non-root with a read-only root filesystem, all capabilities dropped,
`RuntimeDefault` seccomp, no service-account token, and an `emptyDir` for writable scratch space.
The API uses `/health/live` for liveness and `/health/ready` for readiness, so a database outage
takes replicas out of traffic without restarting them.

## Deploy

1. **Build and push images by digest.** Build `api/`, `web/`, and `admin/` with their Dockerfiles,
   then set the digest in each kustomization's `images` entry (`kustomize edit set image
   fastbuild-api=registry.example.com/fastbuild-api@sha256:...`). The Web image bakes in
   `NEXT_PUBLIC_*` and the Admin image bakes in `VITE_*` at build time, so build each once per
   environment's public configuration.

2. **Create scoped secrets outside this repository.** Separate the schema-owner DDL role used
   only by `fastbuild-migrate` from the runtime DML-only role (`SELECT`, `INSERT`, `UPDATE`,
   `DELETE`, and sequence usage; no schema ownership or DDL privileges) used by the API, workers,
   and retention jobs. Keep starter and API secrets in their own Secrets so background jobs never
   mount unrelated credentials. Prefer your platform's secret operator. The imperative equivalent:

   ```bash
   # Schema-owner DDL credentials (mounted ONLY by deploy/kubernetes/migrate)
   kubectl -n fastbuild create secret generic fastbuild-migrate-db-secrets \
     --from-literal=DB_USERNAME=fastbuild_owner \
     --from-literal=DB_PASSWORD='<owner-password>'

   # DML-only runtime credentials (mounted by API, workers, and prune CronJobs)
   kubectl -n fastbuild create secret generic fastbuild-app-db-secrets \
     --from-literal=DB_USERNAME=fastbuild_app \
     --from-literal=DB_PASSWORD='<app-password>'

   # Optional API-only secrets (TOTP, Google OAuth, AI, Sentry; mounted ONLY by API)
   kubectl -n fastbuild create secret generic fastbuild-api-secrets --from-env-file=api.secrets.env

   # Optional mail delivery credentials (mounted by API and notification-worker)
   kubectl -n fastbuild create secret generic fastbuild-mail-secrets --from-env-file=mail.secrets.env

   # Optional Web Push VAPID credentials (WEB_PUSH_VAPID_PUBLIC_KEY, WEB_PUSH_VAPID_PRIVATE_KEY,
   # WEB_PUSH_SUBJECT; mounted by API and notification-worker when the notification component is enabled)
   kubectl -n fastbuild create secret generic fastbuild-web-push-secrets --from-env-file=web-push.secrets.env

   # Starter-scoped secrets (create only for enabled components)
   kubectl -n fastbuild create secret generic fastbuild-webhook-secrets \
     --from-literal=WEBHOOK_ENCRYPTION_KEY='<32+-char-key>'
   kubectl -n fastbuild create secret generic fastbuild-asset-secrets --from-env-file=asset.secrets.env
   ```

3. **Set the configuration.** Edit `config/config.yaml` or patch it from an overlay: `APP_URL`,
   `CORS_ALLOW_ORIGINS`, `DB_HOST`, `OPTIONAL_STARTERS`, and `SERVER_TRUSTED_PROXIES`. Set
   `SERVER_TRUSTED_PROXIES` to the pod CIDR that the Web pods and ingress use. Without it, the API
   logs and rate-limits the Web pod's address instead of the client's. Your ingress must also
   overwrite `X-Real-IP` on every request it forwards to Web.

4. **Migrate, then roll out.** Apply the migration job and wait for it to finish:

   ```bash
   kubectl -n fastbuild apply -k deploy/kubernetes/migrate
   kubectl -n fastbuild wait --for=condition=complete --timeout=10m job/fastbuild-migrate
   ```

   Then roll out the overlay:

   ```bash
   kubectl -n fastbuild apply -k deploy/kubernetes/overlays/example
   ```

   The migration job must use the same `OPTIONAL_STARTERS` as the serving pods.

5. **Expose the Admin Console on its own HTTPS host.** The `fastbuild-admin` pods serve the static
   console on port 8080 and proxy only same-origin `/api/health/ready` and `/api/v1/operator/*` to
   `fastbuild-api:8025` (returning `404` for all other `/api/*` paths, including `/api/metrics`), so
   the operator session cookie stays first-party. Route the whole admin host (for example
   `https://admin.example.com`) to the `fastbuild-admin` Service; do not add a separate `/api` rule.
   Put that exact origin in `OPERATOR_ALLOWED_ORIGINS` (the example overlay does), configure your
   ingress to overwrite `X-Real-IP` and `X-Forwarded-Proto` on requests to `fastbuild-admin` (just
   as for Web), set `ADMIN_TRUSTED_PROXIES` on `fastbuild-admin` to the ingress pod CIDR, and add
   the admin pod CIDR to `SERVER_TRUSTED_PROXIES`. Build the image with
   `VITE_OPTIONAL_FEATURES=operator,...` matching the API starters. To host the console on object
   storage and a CDN instead, drop `admin.yaml` and follow
   [`admin/docs/DEPLOYMENT.md`](../../admin/docs/DEPLOYMENT.md).

## Adapting

- **Selecting starters.** Change `OPTIONAL_STARTERS` once, in the overlay's ConfigMap patch. Then
  add exactly the matching components. A component without its starter fails at start-up.
- **Scaling.** Workers use database leases, so replicas scale horizontally. Budget
  `DB_MAX_OPEN_CONNS` × (API + worker + job pods) against PostgreSQL or pooler capacity.
- **Things the baseline omits on purpose:** Ingress or Gateway, NetworkPolicy,
  HorizontalPodAutoscaler, and ServiceMonitor all depend on the cluster. Add them in your overlay.
  `GET /metrics` is served on the API port.

## Verify

```bash
kubectl kustomize deploy/kubernetes/overlays/example | kubeconform -strict -summary -kubernetes-version 1.30.0
```
