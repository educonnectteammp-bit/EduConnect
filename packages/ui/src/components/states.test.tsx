import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ErrorState } from './ErrorState';
import { Popover } from './Popover';
import { PageSkeleton } from './Skeleton';
import { StatusPage } from './StatusPage';

describe('ErrorState', () => {
  it.each([false, true])('says what failed and tries again (compact: %s)', async (compact) => {
    const retry = vi.fn();
    render(<ErrorState compact={compact} message="The server is busy." onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('The server is busy.');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('has no button when there is nothing to retry', () => {
    render(<ErrorState message="Not available." />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('StatusPage', () => {
  it('is a page with its own heading', () => {
    render(<StatusPage code="403" title="No access" description="Ask an administrator." />);
    expect(screen.getByRole('heading', { level: 1, name: 'No access' })).toBeInTheDocument();
    expect(screen.getByText('403')).toBeInTheDocument();
  });
});

describe('PageSkeleton', () => {
  it('tells screen readers that the page is loading', () => {
    render(<PageSkeleton />);
    expect(screen.getByRole('status', { name: 'Loading page' })).toBeInTheDocument();
  });
});

describe('Popover', () => {
  function setup() {
    render(
      <>
        <Popover label="Notifications" trigger="Bell" className="w-64">
          {(close) => <button onClick={close}>Open message</button>}
        </Popover>
        <button>Elsewhere</button>
      </>,
    );
    return screen.getByRole('button', { name: 'Notifications' });
  }

  it('opens on its button and closes on Escape, giving focus back', async () => {
    const button = setup();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Open message' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Open message' })).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('closes on a click outside, on tabbing away and from inside', async () => {
    const button = setup();
    const inside = () => screen.queryByRole('button', { name: 'Open message' });
    await userEvent.click(button);
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(inside()).not.toBeInTheDocument();
    await userEvent.click(button);
    await userEvent.tab();
    await userEvent.tab();
    expect(inside()).not.toBeInTheDocument();
    await userEvent.click(button);
    await userEvent.click(inside()!);
    expect(inside()).not.toBeInTheDocument();
  });
});
