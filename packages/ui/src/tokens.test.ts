// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { colors, radii, shadows } from './tokens';

const themeCss = readFileSync(
  fileURLToPath(new URL('./styles/theme.css', import.meta.url)),
  'utf8',
);

function flatten(prefix: string, value: unknown): Array<[string, string]> {
  if (typeof value === 'string') return [[prefix, value]];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, inner]) =>
    flatten(`${prefix}-${key}`, inner),
  );
}

describe('design tokens', () => {
  it('theme.css declares every colour from tokens.ts with the same value', () => {
    for (const [name, value] of flatten('--color', colors)) {
      expect(themeCss, name).toContain(`${name}: ${value};`);
    }
  });

  it('theme.css declares the radii and shadows from tokens.ts', () => {
    for (const [name, value] of [...flatten('--radius', radii), ...flatten('--shadow', shadows)]) {
      expect(themeCss, name).toContain(`${name}: ${value};`);
    }
  });
});
