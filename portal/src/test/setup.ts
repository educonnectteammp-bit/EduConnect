import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { session } from '../lib/api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  session.clear();
  localStorage.clear();
});
