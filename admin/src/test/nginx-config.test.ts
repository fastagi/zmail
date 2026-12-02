import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ADMIN_ROOT = resolve(__dirname, '../..');
const TEMPLATE_PATH = resolve(ADMIN_ROOT, 'deploy/nginx/templates/default.conf.template');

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
