import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { session } from '../lib/api';

// findBy*/waitFor give up after 5 s instead of 1 s: the first test of a file renders while
// every worker is still transforming modules, which can take over a second on a busy
// machine (Phase 11). The assertions themselves are unchanged.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  session.clear();
  localStorage.clear();
});

// jsdom has no scrolling; pages call window.scrollTo when a step changes.
window.scrollTo = (() => undefined) as typeof window.scrollTo;
