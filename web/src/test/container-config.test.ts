import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_ROOT = resolve(__dirname, '../..');

function readDockerignoreEntries(): Set<string> {
  const raw = readFileSync(resolve(WEB_ROOT, '.dockerignore'), 'utf8');
  return new Set(
    raw
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#')),
  );
}

describe('web container build hygiene', () => {
  it('excludes .env files, private keys, and local compose from the Docker build context (ZMAIL-24)', () => {
    const entries = readDockerignoreEntries();
    const coversAllEnvFiles =
      entries.has('.env*') || (entries.has('.env') && entries.has('.env.*'));

    expect(coversAllEnvFiles).toBe(true);
    expect(entries.has('*.pem')).toBe(true);
    expect(entries.has('*.key')).toBe(true);
    expect(entries.has('docker-compose.yml')).toBe(true);
  });

  it('binds web/docker-compose.yml to loopback without a hardcoded SESSION_SECRET (ZMAIL-36)', () => {
    const compose = readFileSync(resolve(WEB_ROOT, 'docker-compose.yml'), 'utf8');
    const lines = compose.split(/\r?\n/u);

    expect(
      lines
        .slice(0, 5)
        .some((line) => line.trimStart().startsWith('#') && /local development/iu.test(line)),
    ).toBe(true);

    const portLine = lines.find((line) => /^\s*-\s*["']?[^#]*:3000["']?\s*$/u.test(line));
    expect(portLine).toBeDefined();
    expect(portLine).toMatch(/127\.0\.0\.1/u);

    const secretLine = lines.find((line) => /^\s*SESSION_SECRET\s*:/u.test(line));
    if (secretLine) {
      const value = secretLine.split(':').slice(1).join(':').trim().replace(/^["']|["']$/gu, '');
      expect(value).toMatch(/^\$\{SESSION_SECRET(?::[-?][^}]*)?\}$/u);
    }
  });
});
