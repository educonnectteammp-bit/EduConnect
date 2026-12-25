import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Security headers the hosting config sends with every page (Phase 11 audit). */
const config = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')) as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};
const headers = Object.fromEntries(
  (config.headers.find((h) => h.source === '/(.*)')?.headers ?? []).map((h) => [h.key, h.value]),
);

describe('hosting security headers', () => {
  it('allows only this site’s own scripts and cannot be framed', () => {
    const csp = headers['Content-Security-Policy'] ?? '';
    const script = csp.split(';').find((d) => d.trim().startsWith('script-src')) ?? '';
    expect(script.trim()).toBe("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Strict-Transport-Security']).toMatch(/max-age=\d{8}/);
  });
});

it('the opening animation looks for the session this app saves', () => {
  const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
  const saved = /createSessionStore\('([^']+)'\)/.exec(read('src/lib/api.ts'))?.[1];
  expect(saved).toBeTruthy();
  expect(read('vite.config.ts')).toContain(`sessionKey: '${saved}'`);
});
