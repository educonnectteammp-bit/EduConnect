// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { colors, darkColors, radii, shadows } from './tokens';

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

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

describe('design tokens', () => {
  it('theme.css declares every colour from tokens.ts with the same value', () => {
    for (const [name, value] of flatten('--color', colors)) {
      expect(themeCss, name).toContain(`${name}: ${value};`);
    }
  });

  it('both dark blocks declare every dark colour with the same value', () => {
    const system =
      themeCss.split('@media screen and (prefers-color-scheme: dark)')[1]?.split('}')[0] ?? '';
    const chosen = themeCss.split(":root[data-theme='dark'] {")[1]?.split('}')[0] ?? '';
    for (const [name, value] of flatten('--color', darkColors)) {
      expect(system, `system ${name}`).toContain(`${name}: ${value};`);
      expect(chosen, `chosen ${name}`).toContain(`${name}: ${value};`);
    }
  });

  it('the dark theme names exactly the light theme colours', () => {
    const names = (c: object) =>
      flatten('--color', c)
        .map(([n]) => n)
        .sort();
    expect(names(darkColors)).toEqual(names(colors));
  });

  it('theme.css declares the radii and shadows from tokens.ts', () => {
    for (const [name, value] of [...flatten('--radius', radii), ...flatten('--shadow', shadows)]) {
      expect(themeCss, name).toContain(`${name}: ${value};`);
    }
  });

  // WCAG AA, computed from the tokens, so a later shade change cannot quietly fail it.
  describe.each([
    ['light', colors],
    ['dark', darkColors],
  ] as const)('%s theme contrast', (_name, c) => {
    const softs = [
      c.brand[50],
      c.accent.soft,
      c['success-soft'],
      c['warning-soft'],
      c['danger-soft'],
      c['info-soft'],
    ];
    const surfaces = [c.canvas, c.surface, c.subtle, ...softs];

    it('text is at least 4.5:1 on every surface', () => {
      const text = {
        ink: c.ink,
        'ink-muted': c['ink-muted'],
        'ink-faint': c['ink-faint'],
        'brand-700': c.brand[700],
        'brand-800': c.brand[800],
        'accent-ink': c.accent.ink,
        success: c.success,
        warning: c.warning,
        danger: c.danger,
        info: c.info,
      };
      for (const [name, value] of Object.entries(text)) {
        for (const surface of surfaces) {
          expect(contrast(value, surface), `${name} on ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it('labels on solid fills are at least 4.5:1', () => {
      for (const fill of [c.primary, c['primary-hover'], c['primary-active']]) {
        expect(contrast(c['on-primary'], fill), `primary ${fill}`).toBeGreaterThanOrEqual(4.5);
      }
      for (const name of ['success', 'warning', 'danger', 'info', 'brand'] as const) {
        expect(contrast('#ffffff', c[`${name}-solid`]), name).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('field borders, focus rings and chart bars are at least 3:1', () => {
      for (const surface of [c.canvas, c.surface, c.subtle]) {
        expect(contrast(c['line-strong'], surface)).toBeGreaterThanOrEqual(3);
        expect(contrast(c.brand[600], surface)).toBeGreaterThanOrEqual(3);
      }
    });
  });
});
