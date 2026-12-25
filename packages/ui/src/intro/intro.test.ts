import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { colors, darkColors } from '../tokens';
import { setThemePreference } from '../theme';

// Vitest runs from the package's own folder.
const read = (name: string) => readFileSync(path.resolve('src/intro', name), 'utf8');
const css = read('intro.css');
const SESSION = 'educonnect.test.session';
const root = document.documentElement;

/** Runs boot.js as the page does, at an address and with what the browser has stored. */
function boot(address: string, type: 'navigate' | 'reload' | 'back_forward' = 'navigate') {
  vi.stubGlobal('performance', { getEntriesByType: () => [{ type }] });
  history.replaceState(null, '', address);
  document.body.innerHTML = `<div id="root">${read('boot.html')}</div>${read('intro.html')}`;
  const script = document.createElement('script');
  script.dataset.session = SESSION;
  script.dataset.logo = '/logo.webp';
  vi.spyOn(document, 'currentScript', 'get').mockReturnValue(script);
  new Function(read('boot.js'))();
  return root.dataset.intro === 'play';
}

const ended = () => {
  const event = new Event('animationend', { bubbles: true });
  document.getElementById('intro')!.dispatchEvent(event);
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  if (document.getElementById('intro') && root.dataset.intro) ended();
  for (const name of ['intro', 'introLogo', 'theme', 'boot']) delete root.dataset[name];
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('opening animation', () => {
  it('plays on the first visit to the start or login page, and not on later visits', () => {
    expect(boot('/')).toBe(true);
    ended();
    expect(document.getElementById('intro')).toBeNull();
    expect(root.dataset.intro).toBeUndefined();
    expect(boot('/login')).toBe(false);
    expect(boot('/login', 'back_forward')).toBe(false);
  });

  it.each(['/', '/login', '/login?role=student'])('plays on every refresh of %s', (address) => {
    for (let time = 0; time < 3; time++) {
      expect(boot(address, 'reload')).toBe(true);
      ended();
    }
  });

  it('does not play on a refresh of another page, or for a saved session', () => {
    expect(boot('/reset-password', 'reload')).toBe(false);
    sessionStorage.setItem(SESSION, 'tokens');
    expect(boot('/', 'reload')).toBe(false);
  });

  it.each(['/fees', '/verify-email?token=1', '/reset-password', '/login?role=teacher'])(
    'does not play at %s, and that is not counted as a visit',
    (address) => {
      expect(boot(address)).toBe(false);
      expect(boot('/login')).toBe(true);
    },
  );

  it.each([
    ['remembered', () => localStorage],
    ['this tab only', () => sessionStorage],
  ])('does not play for a saved session (%s), and leaves it alone', (_name, storage) => {
    storage().setItem(SESSION, 'tokens');
    expect(boot('/')).toBe(false);
    expect(storage().getItem(SESSION)).toBe('tokens');
  });

  it('does not play when nothing can be stored, or with data saver on', () => {
    const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(boot('/')).toBe(false);
    blocked.mockRestore();
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    expect(boot('/')).toBe(false);
    expect(boot('/', 'reload')).toBe(false);
  });

  it.each(['keydown', 'click'])(
    'ends early on %s, without holding the key or click back',
    (type) => {
      boot('/');
      const event = new Event(type, { bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      expect(root.dataset.intro).toBe('skip');
      expect(event.defaultPrevented).toBe(false);
    },
  );

  it('goes on while the refresh key is still held down', () => {
    boot('/', 'reload');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, repeat: true }));
    expect(root.dataset.intro).toBe('play');
  });

  it('lets the page below arrive when the logo starts to leave, and clears up in any case', () => {
    vi.useFakeTimers();
    boot('/');
    const start = (animationName: string) =>
      document
        .querySelector('.intro-stage')!
        .dispatchEvent(
          Object.assign(new Event('animationstart', { bubbles: true }), { animationName }),
        );
    start('intro-logo');
    expect(root.dataset.intro).toBe('play');
    start('intro-leave');
    expect(root.dataset.intro).toBe('leave');
    vi.advanceTimersByTime(6000); // even if the browser never reports the end
    expect(root.dataset.intro).toBeUndefined();
    expect(document.getElementById('intro')).toBeNull();
    vi.useRealTimers();
  });

  it('is hidden from screen readers and has nothing to focus', () => {
    boot('/');
    const intro = document.getElementById('intro')!;
    expect(intro).toHaveAttribute('aria-hidden', 'true');
    expect(intro.querySelector('a, button, input, [tabindex]')).toBeNull();
  });

  it('ends without any script, and stands still with reduced motion', () => {
    expect(css).toMatch(/\[data-intro\] #intro \{[^}]*animation: intro-out 2\.2s linear forwards;/);
    expect(css).toMatch(/@keyframes intro-out \{[^@]*visibility: hidden;/);
    const calm = css.split('@media (prefers-reduced-motion: reduce)')[1]!;
    expect(calm).toMatch(/#intro \*::before \{\s*animation: none !important;/);
  });
});

describe('start-up screen', () => {
  it('applies the theme that the app itself saved', () => {
    setThemePreference('dark');
    delete root.dataset.theme;
    boot('/fees');
    expect(root.dataset.theme).toBe('dark');
  });

  it('says so at once when the app code cannot be fetched', () => {
    boot('/fees');
    document.body.appendChild(document.createElement('img')).dispatchEvent(new Event('error'));
    expect(root.dataset.boot).toBeUndefined();
    const script = document.createElement('script');
    script.type = 'text/plain';
    document.body.appendChild(script).dispatchEvent(new Event('error'));
    expect(root.dataset.boot).toBe('failed');
  });

  it('repeats the colours of tokens.ts', () => {
    const wanted = (c: typeof colors | typeof darkColors) => ({
      canvas: c.canvas,
      peach: c.accent.soft,
      lilac: c.brand[50],
      ink: c.ink,
      muted: c['ink-muted'],
    });
    const blocks = [...css.matchAll(/\{([^{}]*--boot-canvas:[^{}]*)\}/g)].map((m) => m[1]!);
    expect(blocks).toHaveLength(3);
    for (const [index, block] of blocks.entries()) {
      for (const [name, value] of Object.entries(wanted(index ? darkColors : colors))) {
        expect(block, `${index} ${name}`).toContain(`--boot-${name}: ${value};`);
      }
    }
  });
});
