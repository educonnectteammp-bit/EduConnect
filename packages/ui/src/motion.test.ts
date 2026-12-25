// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { easings, motion } from './tokens';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = path.resolve(here, '../../..');
const themeCss = readFileSync(path.join(here, 'styles/theme.css'), 'utf8');

/** Looping animations that come with Tailwind. */
const TAILWIND = ['spin', 'pulse', 'bounce'];

const named = (css: string) => [...css.matchAll(/--animate-([a-z-]+):/g)].map((m) => m[1]!);
const [normal, reduced] = themeCss.split(
  '@media (prefers-reduced-motion: reduce) {\n    :root {',
) as [string, string];

/** The app source that ends up in the browser. */
const sources = ['packages/ui/src', 'packages/screens/src', 'admin/src', 'portal/src'].flatMap(
  (folder) =>
    readdirSync(path.join(root, folder), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\.tsx?$/.test(file))
      .map((file) => `${folder}/${file.replaceAll('\\', '/')}`)
      // Shown before the stylesheet arrives, so it has its own rules (intro.test.ts).
      .filter((file) => !file.includes('/intro/')),
);
const text = (file: string) => readFileSync(path.join(root, file), 'utf8');

describe('motion', () => {
  it('theme.css declares the durations and curves from tokens.ts', () => {
    for (const [name, value] of Object.entries(motion)) {
      expect(themeCss, name).toContain(`--motion-${name}: ${value};`);
    }
    for (const [name, value] of Object.entries(easings)) {
      expect(themeCss, name).toContain(`--ease-${name}: ${value};`);
    }
  });

  it('every animation has its reduced-motion version', () => {
    const calm = named(reduced.split('}')[0]!);
    expect(calm.sort()).toEqual([...named(normal), ...TAILWIND].sort());
  });

  it('reduced motion never makes anyone wait for a staggered entrance', () => {
    expect(reduced).toContain('animation-delay: 0s !important;');
    expect(reduced).toContain('transition-delay: 0s !important;');
  });

  it('pages use the named animations and shared durations, not their own', () => {
    const known = new Set([...named(normal), ...TAILWIND]);
    expect(sources.length).toBeGreaterThan(100);
    for (const file of sources) {
      const source = text(file);
      for (const [rule] of source.matchAll(/^\s*animation:.*$/gm)) {
        expect(rule, file).toMatch(/var\(--animate-|animation: none;/);
      }
      if (file.endsWith('theme.css')) continue; // it defines what the others use
      for (const [, name] of source.matchAll(/\banimate-([a-z[][a-z-]*)/g)) {
        expect(known, `${file}: animate-${name}`).toContain(name);
      }
      expect(source, file).not.toMatch(/[\s'"`:](duration-\[?\d|ease-(in|out|in-out|linear)\b)/);
    }
  });
});
