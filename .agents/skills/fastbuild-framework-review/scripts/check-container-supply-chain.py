#!/usr/bin/env python3

"""Keep production image identities, evidence, and scan policy executable."""

from __future__ import annotations

import datetime as dt
import re
import stat
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
FRONTEND = (
    "# syntax=docker.io/docker/dockerfile:1.24.0@sha256:"
    "87999aa3d42bdc6bea60565083ee17e86d1f3339802f543c0d03998580f9cb89"
)
API_BUILDER = (
    "docker.io/library/golang:1.26.11-alpine3.24@sha256:"
    "ecb67f987aa1a57794c91d19ade7ae0209f2f0f5496aaef9e6ae85ddf92d02ab"
)
API_RUNTIME = (
    "gcr.io/distroless/static-debian12:nonroot@sha256:"
    "aef9602f8710ec12bde19d593fed1f76c708531bb7aba205110f1029786ead7b"
)
WEB_BASE = (
    "docker.io/library/node:22.23.5-alpine3.24@sha256:"
    "1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a"
)
ADMIN_RUNTIME = (
    "docker.io/nginxinc/nginx-unprivileged:1.30.6-alpine3.24-slim@sha256:"
    "5d8bb9437d74a600ec5dbf90c035451c724dc33eac8d3a71078f6f8612c345f6"
)
SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")
IGNORE_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]*$")


def require_markers(failures: list[str], path: Path, markers: tuple[str, ...]) -> str:
    content = path.read_text(encoding="utf-8")
    relative = path.relative_to(ROOT)
    for marker in markers:
        if marker not in content:
            failures.append(f"{relative} must contain {marker!r}")
    return content


def check_external_from_pins(failures: list[str], path: Path, content: str) -> None:
    aliases: set[str] = set()
    for line_number, line in enumerate(content.splitlines(), start=1):
        match = re.match(
            r"^FROM\s+(?P<image>\S+)(?:\s+AS\s+(?P<alias>[A-Za-z0-9._-]+))?$",
            line,
            flags=re.IGNORECASE,
        )
        if match is None:
            continue
        image = match.group("image")
        if image != "scratch" and image not in aliases:
            reference, separator, digest = image.rpartition("@sha256:")
            image_name = reference.rsplit("/", maxsplit=1)[-1]
            if (
                not separator
                or not reference
                or ":" not in image_name
                or SHA256_PATTERN.fullmatch(digest) is None
            ):
                failures.append(
                    f"{path.relative_to(ROOT)}:{line_number} external FROM must use "
                    "an exact tag and sha256 digest"
                )
        alias = match.group("alias")
        if alias:
            aliases.add(alias)


def unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        return value[1:-1]
    return value


def check_ignore_policy(failures: list[str]) -> None:
    path = ROOT / ".trivyignore.yaml"
    lines = path.read_text(encoding="utf-8").splitlines()
    entries: list[tuple[int, dict[str, str]]] = []
    current: tuple[int, dict[str, str]] | None = None

    for line_number, line in enumerate(lines, start=1):
        section = re.match(
            r"^(vulnerabilities|secrets|misconfigurations|licenses):\s*(?P<value>.*)$",
            line,
        )
        if section and section.group("value").strip() not in ("", "[]"):
            failures.append(
                f".trivyignore.yaml:{line_number} must not use compact exceptions; "
                "use structured id/statement/expired_at entries"
            )

    for line_number, line in enumerate(lines, start=1):
        entry = re.match(r"^(?P<indent>\s*)-\s+id:\s*(?P<value>[^#]+)", line)
        if entry:
            current = (
                len(entry.group("indent")),
                {"id": unquote(entry.group("value"))},
            )
            entries.append((line_number, current[1]))
            continue
        if current is None:
            continue
        indent, values = current
        field = re.match(
            r"^(?P<indent>\s+)(?P<key>statement|expired_at):\s*(?P<value>[^#]+)",
            line,
        )
        if field and len(field.group("indent")) > indent:
            values[field.group("key")] = unquote(field.group("value"))

    seen: set[str] = set()
    today = dt.date.today()
    for line_number, values in entries:
        identifier = values["id"]
        location = f".trivyignore.yaml:{line_number}"
        if IGNORE_ID_PATTERN.fullmatch(identifier) is None:
            failures.append(f"{location} must use one exact, non-wildcard finding ID")
        if identifier in seen:
            failures.append(f"{location} duplicates finding ID {identifier}")
        seen.add(identifier)
        if not values.get("statement", "").strip():
            failures.append(f"{location} must include a non-empty statement")
        expiry = values.get("expired_at", "")
        try:
            expiry_date = dt.date.fromisoformat(expiry)
        except ValueError:
            failures.append(f"{location} must include expired_at as YYYY-MM-DD")
        else:
            if expiry_date <= today:
                failures.append(f"{location} expired on {expiry_date.isoformat()}")


def check_dockerignore_policy(failures: list[str]) -> None:
    for rel_path in ("api/.dockerignore", "web/.dockerignore", "admin/.dockerignore"):
        path = ROOT / rel_path
        if not path.is_file():
            failures.append(f"{rel_path} is missing")
            continue
        entries = {
            line.strip()
            for line in path.read_text(encoding="utf-8").splitlines()
            if line.strip() and not line.lstrip().startswith("#")
        }
        ignores_all_env = ".env*" in entries or ({".env", ".env.*"} <= entries)
        if not ignores_all_env:
            failures.append(
                f"{rel_path} must exclude .env and .env.* (or .env*) from container build context"
            )
        if rel_path == "web/.dockerignore":
            for pattern in ("*.pem", "*.key", "docker-compose.yml"):
                if pattern not in entries:
                    failures.append(f"{rel_path} must exclude {pattern}")


def check_web_compose_policy(failures: list[str]) -> None:
    path = ROOT / "web/docker-compose.yml"
    if not path.is_file():
        failures.append("web/docker-compose.yml is missing")
        return

    content = path.read_text(encoding="utf-8")
    lines = content.splitlines()
    if not any("local development" in line.lower() for line in lines[:5] if line.lstrip().startswith("#")):
        failures.append("web/docker-compose.yml must be labeled local-development-only in its header comment")

    in_ports = False
    ports_indent = 0
    found_port = False
    for line_no, line in enumerate(lines, start=1):
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(line) - len(line.lstrip(" "))
        if in_ports and indent <= ports_indent:
            in_ports = False
        if stripped == "ports:":
            in_ports = True
            ports_indent = indent
            continue
        if in_ports and stripped.startswith("-"):
            found_port = True
            mapping = stripped[1:].strip().strip("\"'")
            if not (mapping.startswith("127.0.0.1:") or mapping.startswith("${FASTBUILD_WEB_BIND_ADDRESS:-127.0.0.1}:")):
                failures.append(
                    f"web/docker-compose.yml:{line_no} must bind published ports to 127.0.0.1 by default (got {mapping!r})"
                )
        if re.match(r"^SESSION_SECRET\s*:", stripped):
            _, raw_value = stripped.split(":", 1)
            value = raw_value.strip().strip("\"'")
            if value and not re.fullmatch(r"\$\{SESSION_SECRET(?::[-?][^}]*)?\}", value):
                failures.append(
                    f"web/docker-compose.yml:{line_no} must not hardcode SESSION_SECRET"
                )
    if not found_port:
        failures.append("web/docker-compose.yml must define a loopback-bound port mapping")


def _extract_nginx_location(content: str, matcher: str) -> str | None:
    pattern = re.compile(rf"location\s+{re.escape(matcher)}\s*\{{")
    match = pattern.search(content)
    if match is None:
        return None
    depth = 0
    for idx in range(match.start(), len(content)):
        ch = content[idx]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return content[match.start() : idx + 1]
    return None


def check_admin_nginx_policy(failures: list[str]) -> None:
    template_path = ROOT / "admin/deploy/nginx/templates/default.conf.template"
    if not template_path.is_file():
        failures.append("admin/deploy/nginx/templates/default.conf.template is missing")
        return
    content = template_path.read_text(encoding="utf-8")

    health_block = _extract_nginx_location(content, "= /api/health/ready")
    if health_block is None or "proxy_pass ${ADMIN_API_UPSTREAM};" not in health_block:
        failures.append(
            "admin nginx must explicitly allowlist and proxy location = /api/health/ready"
        )
    operator_block = _extract_nginx_location(content, "^~ /api/v1/operator/")
    if operator_block is None or "proxy_pass ${ADMIN_API_UPSTREAM};" not in operator_block:
        failures.append(
            "admin nginx must explicitly allowlist and proxy location ^~ /api/v1/operator/"
        )
    catch_all_block = _extract_nginx_location(content, "^~ /api/")
    if (
        catch_all_block is None
        or "proxy_pass" in catch_all_block
        or "return 404;" not in catch_all_block
    ):
        failures.append(
            "admin nginx location ^~ /api/ must return 404 instead of proxying arbitrary API paths"
        )

    if "map $http_x_real_ip" in content or "map $http_x_forwarded_proto" in content:
        failures.append(
            "admin nginx must not trust client-supplied X-Real-IP or X-Forwarded-Proto unconditionally"
        )
    if (
        "include /tmp/nginx/trusted-proxy-geo.inc;" not in content
        or "include /tmp/nginx/trusted-proxies.inc;" not in content
    ):
        failures.append(
            "admin nginx must gate real-IP and forwarded-proto headers on ADMIN_TRUSTED_PROXIES"
        )
    proxy_inc_path = ROOT / "admin/deploy/nginx/templates/api-proxy.inc.template"
    if not proxy_inc_path.is_file():
        failures.append("admin/deploy/nginx/templates/api-proxy.inc.template is missing")
    else:
        proxy_inc = proxy_inc_path.read_text(encoding="utf-8")
        if "$proxy_add_x_forwarded_for" in proxy_inc or "$admin_real_ip" in proxy_inc:
            failures.append(
                "admin nginx proxy must overwrite X-Real-IP and X-Forwarded-For with verified $remote_addr"
            )
        if (
            "proxy_set_header X-Real-IP $remote_addr;" not in proxy_inc
            or "proxy_set_header X-Forwarded-For $remote_addr;" not in proxy_inc
        ):
            failures.append(
                "admin nginx proxy must set X-Real-IP and X-Forwarded-For to $remote_addr"
            )


def check_kubernetes_secret_isolation(failures: list[str]) -> None:
    migrate_path = ROOT / "deploy/kubernetes/migrate/job.yaml"
    migrate_content = migrate_path.read_text(encoding="utf-8")
    if "fastbuild-migrate-db-secrets" not in migrate_content:
        failures.append("deploy/kubernetes/migrate/job.yaml must use fastbuild-migrate-db-secrets for DDL credentials")
    if "fastbuild-api-secrets" in migrate_content or "fastbuild-app-db-secrets" in migrate_content:
        failures.append("deploy/kubernetes/migrate/job.yaml must not mount runtime API or app DB secrets")

    runtime_manifests = (
        "deploy/kubernetes/base/api.yaml",
        "deploy/kubernetes/base/worker.yaml",
        "deploy/kubernetes/components/asset/cronjob.yaml",
        "deploy/kubernetes/components/maintenance/cronjobs.yaml",
        "deploy/kubernetes/components/notification/deployment.yaml",
        "deploy/kubernetes/components/webhook/deployment.yaml",
        "deploy/kubernetes/components/webhook/cronjob.yaml",
    )
    for rel_path in runtime_manifests:
        content = (ROOT / rel_path).read_text(encoding="utf-8")
        if "fastbuild-migrate-db-secrets" in content:
            failures.append(f"{rel_path} must never mount fastbuild-migrate-db-secrets")
        if "fastbuild-app-db-secrets" not in content:
            failures.append(f"{rel_path} must use fastbuild-app-db-secrets for DML-only database credentials")
        if rel_path != "deploy/kubernetes/base/api.yaml" and "fastbuild-api-secrets" in content:
            failures.append(f"{rel_path} must not mount fastbuild-api-secrets")

    for rel_path in (
        "deploy/kubernetes/components/webhook/deployment.yaml",
        "deploy/kubernetes/components/webhook/cronjob.yaml",
    ):
        content = (ROOT / rel_path).read_text(encoding="utf-8")
        if "fastbuild-webhook-secrets" not in content or "WEBHOOK_ENCRYPTION_KEY" not in content:
            failures.append(f"{rel_path} must mount WEBHOOK_ENCRYPTION_KEY from fastbuild-webhook-secrets")

    asset_content = (ROOT / "deploy/kubernetes/components/asset/cronjob.yaml").read_text(encoding="utf-8")
    if "fastbuild-asset-secrets" not in asset_content:
        failures.append("deploy/kubernetes/components/asset/cronjob.yaml must mount fastbuild-asset-secrets")

    notif_deploy = (ROOT / "deploy/kubernetes/components/notification/deployment.yaml").read_text(encoding="utf-8")
    if "fastbuild-web-push-secrets" not in notif_deploy:
        failures.append(
            "deploy/kubernetes/components/notification/deployment.yaml must mount optional fastbuild-web-push-secrets for Web Push VAPID delivery"
        )
    notif_kust = (ROOT / "deploy/kubernetes/components/notification/kustomization.yaml").read_text(encoding="utf-8")
    if "fastbuild-web-push-secrets" not in notif_kust:
        failures.append(
            "deploy/kubernetes/components/notification/kustomization.yaml must patch optional fastbuild-web-push-secrets onto Deployment/fastbuild-api"
        )
    k8s_readme = (ROOT / "deploy/kubernetes/README.md").read_text(encoding="utf-8")
    if "fastbuild-web-push-secrets" not in k8s_readme:
        failures.append("deploy/kubernetes/README.md must document fastbuild-web-push-secrets")


def check_kubernetes_resource_bounds(failures: list[str]) -> None:
    pod_manifests = (
        "deploy/kubernetes/base/api.yaml",
        "deploy/kubernetes/base/worker.yaml",
        "deploy/kubernetes/base/web.yaml",
        "deploy/kubernetes/base/admin.yaml",
        "deploy/kubernetes/migrate/job.yaml",
        "deploy/kubernetes/components/asset/cronjob.yaml",
        "deploy/kubernetes/components/maintenance/cronjobs.yaml",
        "deploy/kubernetes/components/notification/deployment.yaml",
        "deploy/kubernetes/components/webhook/deployment.yaml",
        "deploy/kubernetes/components/webhook/cronjob.yaml",
    )
    for rel_path in pod_manifests:
        content = (ROOT / rel_path).read_text(encoding="utf-8")
        docs = [doc for doc in re.split(r"(?m)^---\s*$", content) if doc.strip()]
        for doc in docs:
            kind_match = re.search(r"(?m)^kind:\s*(\S+)", doc)
            if kind_match is None or kind_match.group(1) not in {"Deployment", "Job", "CronJob"}:
                continue
            name_match = re.search(r"(?m)^metadata:\s*\n\s+name:\s*(\S+)", doc)
            workload = f"{rel_path} ({kind_match.group(1)}/{name_match.group(1) if name_match else 'unknown'})"

            # Verify resources.requests.{cpu,memory} and resources.limits.{cpu,memory}
            res_match = re.search(
                r"(?m)^(?P<indent>\s+)resources:\s*\n(?P<body>(?:^(?P=indent)\s+.*\n?)*)",
                doc,
            )
            if res_match is None:
                failures.append(f"{workload} must declare CPU and memory requests and limits")
            else:
                body = res_match.group("body")
                for section in ("requests", "limits"):
                    sec_match = re.search(
                        rf"(?m)^(?P<sindent>\s+){section}:\s*\n(?P<sbody>(?:^(?P=sindent)\s+.*\n?)*)",
                        body,
                    )
                    if sec_match is None:
                        failures.append(f"{workload} resources must declare {section}")
                        continue
                    sbody = sec_match.group("sbody")
                    for key in ("cpu", "memory"):
                        if not re.search(rf"(?m)^\s+{key}:\s*\S+", sbody):
                            failures.append(f"{workload} resources.{section} must declare {key}")

            # Verify every emptyDir volume specifies sizeLimit
            lines = doc.splitlines()
            for idx, line in enumerate(lines):
                if not re.match(r"^\s+emptyDir\s*:", line):
                    continue
                if "{}" in line:
                    failures.append(f"{workload} emptyDir volume must declare sizeLimit")
                    continue
                em_indent = len(line) - len(line.lstrip(" "))
                has_size_limit = False
                for sub in lines[idx + 1 :]:
                    if not sub.strip() or sub.lstrip().startswith("#"):
                        continue
                    sub_indent = len(sub) - len(sub.lstrip(" "))
                    if sub_indent <= em_indent:
                        break
                    if re.match(r"^\s+sizeLimit:\s*\S+", sub):
                        has_size_limit = True
                        break
                if not has_size_limit:
                    failures.append(f"{workload} emptyDir volume must declare sizeLimit")


def main() -> int:
    failures: list[str] = []

    api_dockerfile = ROOT / "api/Dockerfile"
    api_content = require_markers(
        failures,
        api_dockerfile,
        (
            FRONTEND,
            f"FROM {API_BUILDER} AS builder",
            f"FROM {API_RUNTIME}",
            'org.opencontainers.image.title="FastBuild API"',
            "org.opencontainers.image.source",
            "org.opencontainers.image.revision",
            "org.opencontainers.image.version",
            "org.opencontainers.image.base.digest",
            'ENTRYPOINT ["/app/fastbuild-server"]',
            "HEALTHCHECK",
        ),
    )
    if api_content.splitlines()[0] != FRONTEND:
        failures.append("api/Dockerfile must pin the reviewed frontend on line 1")
    check_external_from_pins(failures, api_dockerfile, api_content)

    web_dockerfile = ROOT / "web/Dockerfile"
    web_content = require_markers(
        failures,
        web_dockerfile,
        (
            FRONTEND,
            f"FROM {WEB_BASE} AS base",
            "FROM base AS runtime-root",
            "FROM scratch AS runner",
            "rm -rf /usr/local/lib/node_modules /usr/local/include",
            "/usr/local/share/doc /usr/local/share/man /opt/yarn-*",
            "/usr/local/bin/docker-entrypoint.sh /sbin/apk",
            "COPY --from=runtime-root / /",
            'org.opencontainers.image.title="FastBuild Web"',
            "org.opencontainers.image.source",
            "org.opencontainers.image.revision",
            "org.opencontainers.image.version",
            "org.opencontainers.image.base.digest",
            "USER 1000:1000",
            "HEALTHCHECK",
            'CMD ["node", "server.js"]',
        ),
    )
    if web_content.splitlines()[0] != FRONTEND:
        failures.append("web/Dockerfile must pin the reviewed frontend on line 1")
    check_external_from_pins(failures, web_dockerfile, web_content)

    admin_dockerfile = ROOT / "admin/Dockerfile"
    admin_content = require_markers(
        failures,
        admin_dockerfile,
        (
            FRONTEND,
            f"FROM {WEB_BASE} AS builder",
            f"FROM {ADMIN_RUNTIME} AS runtime-root",
            "FROM scratch AS runner",
            "rm -rf /sbin/apk /etc/apk",
            "COPY --from=runtime-root / /",
            'org.opencontainers.image.title="FastBuild Admin"',
            "org.opencontainers.image.source",
            "org.opencontainers.image.revision",
            "org.opencontainers.image.version",
            "org.opencontainers.image.base.digest",
            "USER 101:101",
            "HEALTHCHECK",
        ),
    )
    if admin_content.splitlines()[0] != FRONTEND:
        failures.append("admin/Dockerfile must pin the reviewed frontend on line 1")
    check_external_from_pins(failures, admin_dockerfile, admin_content)

    for relative, expected_materials, expected_inputs in (
        (
            "api/scripts/verify-container.sh",
            3,
            (FRONTEND, API_BUILDER, API_RUNTIME),
        ),
        ("web/scripts/verify-container.sh", 2, (FRONTEND, WEB_BASE)),
        (
            "admin/scripts/verify-container.sh",
            3,
            (FRONTEND, WEB_BASE, ADMIN_RUNTIME),
        ),
    ):
        path = ROOT / relative
        require_markers(
            failures,
            path,
            (
                "docker buildx build",
                "BUILDX_METADATA_PROVENANCE=max",
                '--metadata-file "${BUILD_METADATA_OUTPUT}"',
                "https://mobyproject.org/buildkit@v1",
                f"len(materials) < {expected_materials}",
                "org.opencontainers.image.source",
                "org.opencontainers.image.revision",
                "org.opencontainers.image.version",
                "org.opencontainers.image.base.digest",
                "HEALTHCHECK",
            ),
        )
        script_content = path.read_text(encoding="utf-8")
        for expected_input in expected_inputs:
            digest = expected_input.rsplit("sha256:", maxsplit=1)[1]
            if digest not in script_content:
                failures.append(f"{relative} must verify material digest {digest}")
        if not (path.stat().st_mode & stat.S_IXUSR):
            failures.append(f"{relative} must be executable")

    scanner = ROOT / "scripts/container-security.sh"
    scanner_content = require_markers(
        failures,
        scanner,
        (
            'TRIVY_VERSION="0.72.0"',
            "88f208680dc05da2b459e19b4f5aa2b4dc7c2117892ba4aab2ae63baba330016",
            "ee5e60df8a98e5b89fd74a6d86f9e5c7e9a266a35002cb1e43291698b3bfee08",
            "bbb64b9695866ce4a7a8f5c9592002c5961cab378577fa3f8a040df362b9b2ea",
            "2ca2c023109c2db6b2b77366b6717291452d4531167377d95c79547f0c8e3467",
            "ed3cf122060f61818fe1f735fd97557954e16e10bc8b058af9852271cf2e91b3",
            "--detection-priority precise",
            "--scanners vuln,secret",
            "--severity HIGH,CRITICAL",
            "--exit-code 1",
            "--exit-on-eol 1",
            "CycloneDX 1.7",
            "checksum-verified archive every run",
            "validate-container-sbom.py",
        ),
    )
    if "--ignore-unfixed" in scanner_content:
        failures.append("scripts/container-security.sh must not hide unfixed findings")
    if not (scanner.stat().st_mode & stat.S_IXUSR):
        failures.append("scripts/container-security.sh must be executable")

    sbom_validator = ROOT / "scripts/validate-container-sbom.py"
    require_markers(
        failures,
        sbom_validator,
        (
            "aquasecurity:trivy:ImageID",
            "aquasecurity:trivy:Reference",
            "aquasecurity:trivy:RepoTag",
            "pkg:oci/",
            "--self-test",
        ),
    )
    if not (sbom_validator.stat().st_mode & stat.S_IXUSR):
        failures.append("scripts/validate-container-sbom.py must be executable")
    validator_test = subprocess.run(
        [sys.executable, str(sbom_validator), "--self-test"],
        check=False,
        capture_output=True,
        text=True,
    )
    if validator_test.returncode != 0:
        failures.append(
            "scripts/validate-container-sbom.py self-test failed: "
            f"{validator_test.stderr.strip() or validator_test.stdout.strip()}"
        )

    check_ignore_policy(failures)
    check_dockerignore_policy(failures)
    check_web_compose_policy(failures)
    check_admin_nginx_policy(failures)
    check_kubernetes_secret_isolation(failures)
    check_kubernetes_resource_bounds(failures)

    require_markers(
        failures,
        ROOT / ".github/workflows/container.yml",
        (
            "pull_request:",
            "schedule:",
            "cron:",
            ".trivyignore.yaml",
            "api/Dockerfile",
            "scripts/container-security.sh",
            "BUILD_METADATA_OUTPUT",
            "OCI_SOURCE: ${{ github.server_url }}/${{ github.repository }}",
            "fastbuild-api.build-metadata.json",
            "fastbuild-api.cdx.json",
            "fastbuild-api-container-security-${{ github.sha }}",
            "retention-days: 14",
        ),
    )
    require_markers(
        failures,
        ROOT / ".github/workflows/web-container.yml",
        (
            "pull_request:",
            "schedule:",
            "cron:",
            ".trivyignore.yaml",
            "web/Dockerfile",
            "scripts/verify-container.sh fastbuild-web:ci",
            "scripts/container-security.sh verify fastbuild-web:ci",
            "OCI_SOURCE: ${{ github.server_url }}/${{ github.repository }}",
            "fastbuild-web.build-metadata.json",
            "fastbuild-web.cdx.json",
            "fastbuild-web-container-security-${{ github.sha }}",
            "retention-days: 14",
        ),
    )
    require_markers(
        failures,
        ROOT / ".github/workflows/admin-container.yml",
        (
            "pull_request:",
            "schedule:",
            "cron:",
            ".trivyignore.yaml",
            "admin/Dockerfile",
            "scripts/verify-container.sh fastbuild-admin:ci",
            "scripts/container-security.sh verify fastbuild-admin:ci",
            "OCI_SOURCE: ${{ github.server_url }}/${{ github.repository }}",
            "fastbuild-admin.build-metadata.json",
            "fastbuild-admin.cdx.json",
            "fastbuild-admin-container-security-${{ github.sha }}",
            "retention-days: 14",
        ),
    )
    require_markers(
        failures,
        ROOT / "Makefile",
        (
            "check-container-supply-chain.py",
            "container-scan:",
            "container-sbom:",
            'test -n "$${IMAGE:-}"',
        ),
    )
    require_markers(
        failures,
        ROOT / "docs/CONTAINER_SECURITY.md",
        (
            "Trivy 0.72.0",
            "CycloneDX 1.7",
            "HIGH/CRITICAL",
            "BuildKit",
            "14 days",
            "unsigned",
            "Cosign",
            "downstream",
            "IMAGE=fastbuild-api:container-check",
        ),
    )

    if failures:
        print("Container supply-chain governance check failed:", file=sys.stderr)
        for failure in failures:
            print(f"  {failure}", file=sys.stderr)
        return 1

    print(
        "Container supply-chain governance check passed "
        "(3 digest-pinned images, BuildKit evidence, CycloneDX 1.7, Trivy 0.72.0)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
