import { ApiClientError } from '@educonnect/api-client';
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import appConfig from '../../app.config';
import { colors, darkColors } from '../../../packages/ui/src/tokens';
import { splashColors } from './palette';
import { isUnreachable, SPLASH_LOGO, SPLASH_TIMES, splashStage } from './splash';

const { minimum, status, note } = SPLASH_TIMES;

describe('opening splash', () => {
  it.each([
    // The app is ready early: the animation is finished first, and then nothing is waited for.
    ['ready', 0, 'opening'],
    ['ready', minimum, 'leaving'],
    // Ready late: it leaves at once.
    ['ready', note, 'leaving'],
    // A slow server is explained step by step, and the splash never leaves by itself.
    ['checking', minimum, 'opening'],
    ['checking', status, 'checking'],
    ['checking', note, 'slow'],
    // No connection is known at once, but it does not cut the animation off.
    ['unreachable', 0, 'opening'],
    ['unreachable', minimum, 'unreachable'],
  ] as const)('%s after %i ms: %s', (start, elapsed, stage) => {
    expect(splashStage(start, elapsed, minimum)).toBe(stage);
  });

  it('leaves at once when there is nothing to finish (a tap, or back from memory)', () => {
    expect(splashStage('ready', 0, 0)).toBe('leaving');
  });

  it('is over within two seconds when the server answers in time', () => {
    expect(SPLASH_TIMES.minimum + SPLASH_TIMES.leave).toBeLessThanOrEqual(2000);
    expect(SPLASH_TIMES.calm).toBeLessThan(SPLASH_TIMES.minimum);
  });
});

describe('a failed session check', () => {
  const failed = (status: number) => new ApiClientError('x', { code: 'x', status });

  it('offers to try again when nobody answered', () => {
    for (const code of [0, 429, 500, 502, 503]) expect(isUnreachable(failed(code))).toBe(true);
    expect(isUnreachable(new TypeError('Network request failed'))).toBe(true);
    const wifiPage = new ApiClientError('x', { code: 'invalid_response', status: 200 });
    expect(isUnreachable(wifiPage)).toBe(true);
  });

  it('is an answer when the server refused this account', () => {
    for (const code of [401, 403, 404]) expect(isUnreachable(failed(code))).toBe(false);
  });
});

describe('the picture Android shows first', () => {
  const plugin = appConfig({ config: {} } as Parameters<typeof appConfig>[0]).plugins?.find(
    (entry) => Array.isArray(entry) && entry[0] === 'expo-splash-screen',
  ) as [string, Record<string, unknown> & { dark: Record<string, unknown> }];
  const options = plugin[1];

  it('has the size and colours the app continues with', () => {
    expect(options.imageWidth).toBe(SPLASH_LOGO.nativeSize);
    expect(options.backgroundColor).toBe(splashColors.light.canvas);
    expect(options.dark.backgroundColor).toBe(splashColors.dark.canvas);
    expect(options.dark.image).toBe(options.image);
    expect(existsSync(String(options.image))).toBe(true);
  });

  it('fits in the circle that Android 12 and later cut out (192 dp)', () => {
    expect(SPLASH_LOGO.nativeSize * Math.SQRT2).toBeLessThan(192);
  });

  it('uses the colours of the website', () => {
    for (const [splash, web] of [
      [splashColors.light, colors],
      [splashColors.dark, darkColors],
    ] as const) {
      expect(splash).toMatchObject({
        canvas: web.canvas,
        peach: web.accent.soft,
        lilac: web.brand[50],
        ink: web.ink,
        muted: web['ink-muted'],
        accent: web.accent.ink,
      });
    }
  });
});
