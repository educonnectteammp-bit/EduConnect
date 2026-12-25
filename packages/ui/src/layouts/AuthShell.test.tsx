import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type * as Shell from './AuthShell';

const brand = { name: 'EduConnect' };

// The logo arrives once per page load, so every test starts with a fresh page.
let AuthShell: typeof Shell.AuthShell;
beforeEach(async () => {
  vi.resetModules();
  ({ AuthShell } = await import('./AuthShell'));
});

const shell = (title: string, note = '') => (
  <AuthShell brand={brand} title={title}>
    <input aria-label="Name" />
    {note}
  </AuthShell>
);
const card = () => screen.getByRole('heading').closest('[data-card]')!;

it('brings the logo and the card in once, and the content of every new screen', () => {
  const { unmount } = render(shell('Welcome'));
  expect(card()).toHaveClass('arrive');
  unmount();
  render(shell('Student Login'));
  expect(card()).not.toHaveClass('arrive');
  expect(screen.getByRole('heading').parentElement).toHaveClass('arrive');
});

it('starts the content afresh for a new title, and never while a screen is in use', async () => {
  const { rerender } = render(shell('Your details'));
  const box = screen.getByLabelText('Name');
  await userEvent.type(box, 'Asha');
  rerender(shell('Your details', 'Please check this.'));
  expect(screen.getByLabelText('Name')).toBe(box);
  expect(box).toHaveValue('Asha');
  rerender(shell('Your child'));
  expect(screen.getByLabelText('Name')).not.toBe(box);
});

it('leaves the entrance to content that brings in its own parts', () => {
  render(
    <AuthShell brand={brand} title="Welcome" parts>
      <p>Cards</p>
    </AuthShell>,
  );
  expect(screen.getByText('Cards').parentElement).not.toHaveClass('arrive');
});
