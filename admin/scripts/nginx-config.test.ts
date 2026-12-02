import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ADMIN_ROOT = process.cwd();
const TEMPLATE_PATH = resolve(ADMIN_ROOT, 'deploy/nginx/templates/default.conf.template');
const PROXY_INC_PATH = resolve(ADMIN_ROOT, 'deploy/nginx/templates/api-proxy.inc.template');
const RENDER_SCRIPT_PATH = resolve(ADMIN_ROOT, 'deploy/nginx/05-admin-render-dir.sh');

function extractLocationBlock(config: string, matcher: string): string | null {
  const escaped = matcher.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const startRe = new RegExp(`location\\s+${escaped}\\s*\\{`, 'u');
  const match = startRe.exec(config);
  if (!match) {
    return null;
  }
  let depth = 0;
  for (let index = match.index; index < config.length; index += 1) {
    const ch = config[index];
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return config.slice(match.index, index + 1);
      }
    }
  }
  return null;
}

describe('admin nginx proxy allowlist (ZMAIL-21)', () => {
  it('proxies only /api/health/ready and /api/v1/operator/ and returns 404 for all other /api paths', () => {
    const template = readFileSync(TEMPLATE_PATH, 'utf8');

    const healthReadyBlock = extractLocationBlock(template, '= /api/health/ready');
    expect(healthReadyBlock).not.toBeNull();
    expect(healthReadyBlock).toContain('rewrite ^/api/health/ready$ /health/ready break;');
    expect(healthReadyBlock).toContain('proxy_pass ${ADMIN_API_UPSTREAM};');

    const operatorBlock = extractLocationBlock(template, '^~ /api/v1/operator/');
    expect(operatorBlock).not.toBeNull();
    expect(operatorBlock).toContain('rewrite ^/api(/v1/operator/.*)$ $1 break;');
    expect(operatorBlock).toContain('proxy_pass ${ADMIN_API_UPSTREAM};');

    const catchAllApiBlock = extractLocationBlock(template, '^~ /api/');
    expect(catchAllApiBlock).not.toBeNull();
    expect(catchAllApiBlock).not.toContain('proxy_pass');
    expect(catchAllApiBlock).toContain('return 404;');
    expect(catchAllApiBlock).toContain('include /tmp/nginx/security-headers.inc;');

    const exactApiBlock = extractLocationBlock(template, '= /api');
    expect(exactApiBlock).not.toBeNull();
    expect(exactApiBlock).not.toContain('proxy_pass');
    expect(exactApiBlock).toContain('return 404;');
  });
});

describe('admin nginx trusted-proxy header hygiene (ZMAIL-22)', () => {
  function runRenderScript(env: Record<string, string>) {
    const outDir = mkdtempSync(join(tmpdir(), 'admin-nginx-test-'));
    try {
      execFileSync('sh', [RENDER_SCRIPT_PATH], {
        env: {
          PATH: process.env.PATH ?? '/usr/bin:/bin',
          NGINX_ENVSUBST_OUTPUT_DIR: outDir,
          ...env,
        },
        stdio: 'pipe',
      });
      return {
        geo: readFileSync(join(outDir, 'trusted-proxy-geo.inc'), 'utf8'),
        realip: readFileSync(join(outDir, 'trusted-proxies.inc'), 'utf8'),
      };
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }

  it('never blindly forwards client X-Real-IP, X-Forwarded-For, or X-Forwarded-Proto', () => {
    const template = readFileSync(TEMPLATE_PATH, 'utf8');
    const proxyInc = readFileSync(PROXY_INC_PATH, 'utf8');

    expect(template).not.toContain('map $http_x_real_ip');
    expect(template).not.toContain('map $http_x_forwarded_proto');
    expect(template).toContain('include /tmp/nginx/trusted-proxy-geo.inc;');
    expect(template).toContain('include /tmp/nginx/trusted-proxies.inc;');
    expect(template).toContain(
      'map "$admin_trusted_proxy:$http_x_forwarded_proto" $admin_forwarded_proto',
    );

    expect(proxyInc).not.toContain('$proxy_add_x_forwarded_for');
    expect(proxyInc).not.toContain('$admin_real_ip');
    expect(proxyInc).toContain('proxy_set_header X-Real-IP $remote_addr;');
    expect(proxyInc).toContain('proxy_set_header X-Forwarded-For $remote_addr;');
    expect(proxyInc).toContain('proxy_set_header X-Forwarded-Proto $admin_forwarded_proto;');
  });

  it('fails closed when ADMIN_TRUSTED_PROXIES is unset and emits real_ip directives only for valid CIDRs', () => {
    const empty = runRenderScript({});
    expect(empty.geo).toContain('geo $realip_remote_addr $admin_trusted_proxy');
    expect(empty.geo).toContain('default 0;');
    expect(empty.realip).not.toContain('set_real_ip_from');

    const configured = runRenderScript({
      ADMIN_TRUSTED_PROXIES: '10.244.0.0/16,127.0.0.1,fd00::/8',
      ADMIN_REAL_IP_HEADER: 'X-Real-IP',
    });
    expect(configured.geo).toContain('10.244.0.0/16 1;');
    expect(configured.geo).toContain('127.0.0.1 1;');
    expect(configured.geo).toContain('fd00::/8 1;');
    expect(configured.realip).toContain('set_real_ip_from 10.244.0.0/16;');
    expect(configured.realip).toContain('set_real_ip_from 127.0.0.1;');
    expect(configured.realip).toContain('set_real_ip_from fd00::/8;');
    expect(configured.realip).toContain('real_ip_header X-Real-IP;');
    expect(configured.realip).toContain('real_ip_recursive on;');
  });

  it('rejects wildcard CIDRs, malformed proxies, injection payloads, and unsupported real-ip headers', () => {
    for (const bad of [
      '0.0.0.0/0',
      '::/0',
      'all',
      '10.0.0.1; return 200;',
      '10.0.0.1,',
      '999.1.1.1',
    ]) {
      expect(() => runRenderScript({ ADMIN_TRUSTED_PROXIES: bad })).toThrow();
    }
    expect(() =>
      runRenderScript({
        ADMIN_TRUSTED_PROXIES: '10.0.0.0/8',
        ADMIN_REAL_IP_HEADER: 'X-Custom-Header',
      }),
    ).toThrow();
  });
});
