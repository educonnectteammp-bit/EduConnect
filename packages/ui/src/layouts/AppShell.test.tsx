import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Navigate, Route, Routes, useParams } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppShell } from './AppShell';

const animate = vi.fn();
beforeEach(() => {
  // jsdom has no animations; every call here is one page that fades in.
  HTMLElement.prototype.animate = animate;
});
afterEach(() => {
  animate.mockReset();
  Reflect.deleteProperty(HTMLElement.prototype, 'animate');
});

function Student() {
  const { id } = useParams();
  return (
    <>
      <p>Student {id}</p>
      <input aria-label="Note" />
    </>
  );
}

const to = {
  Dashboard: '/',
  'Student one': '/students/1',
  'Student two': '/students/2',
  Mine: '/mine',
};
const open = () =>
  render(
    <MemoryRouter>
      <Routes>
        <Route
          element={
            <AppShell
              mobileNav="drawer"
              brand={{ name: 'EduConnect' }}
              navItems={[
                { to: '/', label: 'Home', end: true },
                { to: '/students', label: 'Students' },
              ]}
              headerContent={Object.entries(to).map(([name, path]) => (
                <Link key={path} to={path}>
                  {name}
                </Link>
              ))}
            />
          }
        >
          <Route index element={<p>Figures</p>} />
          <Route path="students/:id" element={<Student />} />
          <Route path="mine" element={<Navigate to="/students/1" replace />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
const go = (name: keyof typeof to) => userEvent.click(screen.getByRole('link', { name }));
const fresh = () => screen.getByRole('main').closest('[data-fresh]') !== null;

it('marks a page as fresh only the first time it is open', async () => {
  open();
  expect(fresh()).toBe(true);
  await go('Student one');
  expect(fresh()).toBe(true);
  // The page of another student is the same page.
  await go('Student two');
  expect(fresh()).toBe(false);
  await go('Dashboard');
  expect(screen.getByText('Figures')).toBeInTheDocument();
  expect(fresh()).toBe(false);
});

it('starts again after the next sign-in', async () => {
  const { unmount } = open();
  await go('Student one');
  await go('Dashboard');
  unmount();
  open();
  expect(fresh()).toBe(true);
});

it('fades in a new page without building anything again', async () => {
  open();
  expect(animate).not.toHaveBeenCalled(); // the first page is there at once
  await go('Student one');
  expect(animate).toHaveBeenCalledTimes(1);
  const note = screen.getByLabelText('Note');
  await userEvent.type(note, 'Call back');
  await go('Student two');
  expect(animate).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('Note')).toBe(note);
  expect(note).toHaveValue('Call back');
});

it('fades once when an address forwards to another', async () => {
  open();
  await go('Mine');
  expect(screen.getByText('Student 1')).toBeInTheDocument();
  expect(animate.mock.calls.length).toBeLessThanOrEqual(1);
});

it('names the open page in the tab and says a new one aloud, without naming anyone', async () => {
  document.title = 'EduConnect';
  const { container, unmount } = open();
  const spoken = () => container.querySelector('[aria-live]')?.textContent;
  expect(document.title).toBe('Home · EduConnect');
  expect(spoken()).toBe('');
  await go('Student one');
  expect(document.title).toBe('Students · EduConnect');
  expect(spoken()).toBe('Students page');
  unmount();
  expect(document.title).toBe('EduConnect');
});
