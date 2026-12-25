import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NavCount } from '../layouts/NavCount';
import { SidebarNav } from '../layouts/SidebarNav';
import { useAfterClick } from '../utils/useAfterClick';
import { Modal } from './Modal';
import { Popover } from './Popover';
import { DialogPresence } from './Presence';
import { ToastProvider, useToast } from './Toast';

/** jsdom animates nothing. This makes every element take its time until `rest()`. */
function animations() {
  let rest = () => {};
  const finished = new Promise<void>((resolve) => (rest = resolve));
  HTMLElement.prototype.getAnimations = () => [{ finished } as unknown as Animation];
  return () => act(async () => rest());
}
afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations');
  vi.useRealTimers();
});

function CourseModal({ name, onClose }: { name: string; onClose(): void }) {
  const [text, setText] = useState(name);
  return (
    <Modal open title={`Edit ${name}`} onClose={onClose}>
      <input aria-label="Name" value={text} onChange={(e) => setText(e.target.value)} />
    </Modal>
  );
}
function Courses() {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <>
      {['Physics', 'Maths'].map((name) => (
        <button key={name} onClick={() => setEditing(name)}>
          {name}
        </button>
      ))}
      <DialogPresence>
        {editing ? <CourseModal name={editing} onClose={() => setEditing(null)} /> : null}
      </DialogPresence>
    </>
  );
}
const openDialog = () => document.querySelector('dialog[open]');

describe('dialogs', () => {
  it('close at once and keep their words until they have faded', async () => {
    const rest = animations();
    render(<Courses />);
    await userEvent.click(screen.getByText('Physics'));
    expect(openDialog()).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Close'));
    expect(openDialog()).toBeNull();
    expect(screen.getByText('Edit Physics').closest('dialog')).toHaveProperty('inert', true);
    await rest();
    expect(screen.queryByText('Edit Physics')).toBeNull();
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('never show what was typed for the one before', async () => {
    animations();
    render(<Courses />);
    await userEvent.click(screen.getByText('Physics'));
    await userEvent.type(screen.getByLabelText('Name'), ' II');
    await userEvent.click(screen.getByLabelText('Close'));
    await userEvent.click(screen.getByText('Maths')); // the first one is still fading
    expect(openDialog()).toHaveTextContent('Edit Maths');
    expect(screen.getByLabelText('Name')).toHaveValue('Maths');
  });

  it('go at once where nothing is animated', async () => {
    render(<Courses />);
    await userEvent.click(screen.getByText('Physics'));
    await userEvent.click(screen.getByLabelText('Close'));
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('are closed before the page takes them away, so the browser returns the focus', async () => {
    const close = vi.fn(function (this: HTMLDialogElement) {
      expect(this.isConnected).toBe(true);
      this.removeAttribute('open');
    });
    HTMLDialogElement.prototype.close = close;
    const { unmount } = render(<CourseModal name="Physics" onClose={() => {}} />);
    unmount();
    expect(close).toHaveBeenCalledOnce();
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  });
});

it('a panel fades out as it was and cannot be used meanwhile', async () => {
  const rest = animations();
  render(
    <Popover label="Account" trigger="DA" className="w-64">
      {() => <button>Log out</button>}
    </Popover>,
  );
  await userEvent.click(screen.getByLabelText('Account'));
  await userEvent.keyboard('{Escape}');
  expect(screen.getByText('Log out').closest('[data-card]')).toHaveAttribute('inert');
  expect(screen.getByLabelText('Account')).toHaveFocus();
  await rest();
  expect(screen.queryByText('Log out')).toBeNull();
});

it('a count makes itself noticed when it rises, not when it falls or is simply there', () => {
  const { container, rerender } = render(<NavCount value={2} />);
  const moves = () => container.querySelector('.animate-settle') !== null;
  expect(moves()).toBe(false);
  rerender(<NavCount value={3} />);
  expect(moves()).toBe(true);
  const badge = container.firstChild;
  rerender(<NavCount value={1} />);
  expect(container.firstChild).toBe(badge); // the same one, so nothing plays again
  rerender(<NavCount value={0} />);
  expect(container).toBeEmptyDOMElement();
});

it('a closed menu group has no links, also while it folds', async () => {
  const items = Array.from({ length: 20 }, (_, i) => ({
    to: `/${i}`,
    label: `Page ${i}`,
    section: i < 10 ? 'First' : 'Second',
  }));
  const rest = animations();
  render(
    <MemoryRouter>
      <SidebarNav items={items} />
    </MemoryRouter>,
  );
  const group = screen.getByRole('button', { name: 'Second' });
  expect(screen.queryByText('Page 12')).toBeNull();
  await userEvent.click(group);
  const list = document.getElementById(group.getAttribute('aria-controls')!)!;
  expect(screen.getByRole('link', { name: 'Page 12' })).toBeInTheDocument();
  expect(list).not.toHaveAttribute('inert');
  await userEvent.click(group);
  expect(list).toHaveAttribute('inert');
  await rest();
  expect(screen.queryByText('Page 12')).toBeNull();
});

it('a message fades out before it goes', async () => {
  const rest = animations();
  function Save() {
    const toast = useToast();
    return <button onClick={() => toast.success('Saved')}>Save</button>;
  }
  render(
    <ToastProvider>
      <Save />
    </ToastProvider>,
  );
  await userEvent.click(screen.getByText('Save'));
  await userEvent.click(screen.getByLabelText('Dismiss message'));
  expect(screen.getByText('Saved').closest('[role]')).toHaveClass('animate-leave');
  await rest();
  expect(screen.queryByText('Saved')).toBeNull();
});

describe('useAfterClick', () => {
  const left = vi.fn();
  function Field() {
    const afterClick = useAfterClick();
    return <input aria-label="Email" onBlur={() => afterClick(left)} />;
  }
  const start = () => {
    left.mockReset();
    vi.useFakeTimers();
    render(<Field />);
    return screen.getByLabelText('Email');
  };

  it('does not hold up leaving a field with the keyboard', () => {
    fireEvent.blur(start());
    expect(left).toHaveBeenCalledOnce();
  });

  it('waits until a click has landed', () => {
    const field = start();
    fireEvent.pointerDown(document.body);
    fireEvent.blur(field);
    vi.advanceTimersByTime(1000); // however long the button is held
    expect(left).not.toHaveBeenCalled();
    fireEvent.pointerUp(document.body);
    fireEvent.click(document.body);
    expect(left).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(left).toHaveBeenCalledOnce();
  });

  it('does not wait for ever when no click comes', () => {
    const field = start();
    fireEvent.pointerDown(document.body);
    fireEvent.blur(field);
    fireEvent.pointerCancel(document.body);
    vi.advanceTimersByTime(400);
    expect(left).toHaveBeenCalledOnce();
  });
});
