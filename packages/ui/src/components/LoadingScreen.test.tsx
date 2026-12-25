import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LoadingScreen } from './LoadingScreen';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('says what is going on, and explains only a long wait', () => {
  const { unmount } = render(
    <LoadingScreen label="Checking…" slowNote="The server may be slow." />,
  );
  expect(screen.getByRole('status')).toHaveTextContent('Checking…');
  act(() => void vi.advanceTimersByTime(3900));
  expect(screen.queryByText('The server may be slow.')).toBeNull();
  act(() => void vi.advanceTimersByTime(200));
  expect(screen.getByRole('status')).toHaveTextContent('The server may be slow.');
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
