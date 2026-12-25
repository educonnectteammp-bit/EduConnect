/*
 * Runs before the first paint. It is a file of its own because the live sites do not allow
 * scripts written inside the page. It
 *   1. applies a saved Light or Dark choice, so the wrong theme never shows (ADR-051);
 *   2. decides whether the opening animation plays, and clears it away afterwards;
 *   3. shows the "has not loaded" message at once if the app's code cannot be fetched.
 * It only looks whether a session is saved. It never reads or changes it.
 */
(() => {
  const root = document.documentElement;
  const { session, logo } = document.currentScript.dataset;
  const THEME = 'educonnect.theme';
  const SEEN = 'educonnect.intro';

  /** On the first visit, and each time the start or login page is refreshed. */
  function shouldPlay() {
    // Links in emails and saved pages open directly, and so does a signed-in visitor.
    const { pathname, search } = location;
    if (pathname !== '/' && pathname !== '/login') return false;
    if (localStorage.getItem(session) || sessionStorage.getItem(session)) return false;
    if (navigator.connection?.saveData) return false;
    if (performance.getEntriesByType('navigation')[0]?.type !== 'reload') {
      // The portal's Teacher card (?role=) comes from a page that has already shown it.
      if (new URLSearchParams(search).has('role')) return false;
      if (localStorage.getItem(SEEN)) return false;
    }
    localStorage.setItem(SEEN, '1');
    return true;
  }

  let play = false;
  try {
    const theme = localStorage.getItem(THEME);
    if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
    play = shouldPlay();
  } catch {
    // Storage is switched off: the device's theme, and no animation (it would play every time).
  }

  // Only while the app has not drawn anything yet: its first screen replaces [data-boot].
  addEventListener(
    'error',
    ({ target }) => {
      const ours = target === window || target instanceof HTMLScriptElement;
      if (ours && document.querySelector('[data-boot]')) root.dataset.boot = 'failed';
    },
    true,
  );
  document.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-boot-reload]')) {
      event.preventDefault();
      location.reload(); // unlike the link itself, keeps what is after a # in the address
    }
  });

  if (!play) return;
  root.dataset.intro = 'play';

  const picture = new Image();
  picture.onload = () => (root.dataset.introLogo = 'ready');
  picture.src = logo;

  // The stylesheet ends the animation by itself. This removes what is left, or ends it early.
  // F5 or Ctrl+R still held down after a refresh repeats itself: that is not a wish to skip.
  const skip = ({ repeat }) => {
    if (!repeat) root.dataset.intro = 'skip';
  };
  // The sign-in screen below holds its own entrance back until the logo starts to leave.
  const leave = ({ animationName }) => {
    if (animationName === 'intro-leave' && root.dataset.intro === 'play') {
      root.dataset.intro = 'leave';
    }
  };
  const end = () => {
    document.getElementById('intro')?.remove();
    delete root.dataset.intro;
    delete root.dataset.introLogo;
    document.removeEventListener('animationstart', leave);
    document.removeEventListener('animationend', done);
    document.removeEventListener('keydown', skip, true);
    document.removeEventListener('click', skip, true);
  };
  const done = ({ target }) => {
    if (target.id === 'intro') end();
  };
  document.addEventListener('animationstart', leave);
  document.addEventListener('animationend', done);
  setTimeout(end, 6000); // whatever happens, the page below never stays hidden
  document.addEventListener('keydown', skip, true);
  document.addEventListener('click', skip, true);
})();
