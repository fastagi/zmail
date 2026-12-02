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
});
