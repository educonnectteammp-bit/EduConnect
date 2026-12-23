import { useAuth } from '@educonnect/api-client/react';
import { Avatar, Popover, Spinner, ThemeChooser } from '@educonnect/ui';
import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { roleLabel } from './format';

/**
 * Profile menu: the signed-in user's initials and name open a small panel with the
 * account link and sign-out. A disclosure (button + panel), closed by Escape, a
 * click outside, or choosing an item; focus returns to the button.
 */
export function UserMenu() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  if (!user) return null;

  async function onSignOut() {
    setBusy(true);
    try {
      await signOut();
    } finally {
      setBusy(false);
      void navigate('/login', { replace: true });
    }
  }

  return (
    <Popover
      label={`Account menu for ${user.full_name}`}
      buttonClassName="flex min-h-10 items-center gap-2 px-1.5 py-1"
      className="w-72 max-w-[calc(100vw-1.5rem)] pb-1.5"
      trigger={
        <>
          <Avatar name={user.full_name} size="sm" />
          <span className="hidden min-w-0 flex-col items-start text-left sm:flex">
            <span className="max-w-40 truncate text-sm font-medium text-ink">{user.full_name}</span>
            <span className="text-xs text-ink-muted">{roleLabel(user.role)}</span>
          </span>
          <ChevronDown className="size-4 text-ink-muted" aria-hidden />
        </>
      }
    >
      {(close) => (
        <>
          <div className="flex items-center gap-3 bg-linear-120 from-accent-soft via-surface to-brand-50 px-4 py-4">
            <Avatar name={user.full_name} />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{user.full_name}</p>
              <p className="truncate text-xs text-ink-muted">{user.email}</p>
              {user.institution ? (
                <p className="mt-0.5 truncate text-xs text-ink-muted">{user.institution.name}</p>
              ) : null}
            </div>
          </div>
          <div className="mb-1.5 border-y border-line/70 px-4 py-3">
            <ThemeChooser />
          </div>
          <Link
            to="/account"
            onClick={close}
            className="flex h-11 items-center gap-3 px-4 text-sm text-ink hover:bg-subtle"
          >
            <UserRound className="size-4 text-ink-muted" aria-hidden />
            Account and security
          </Link>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onSignOut()}
            className="flex h-11 w-full items-center gap-3 px-4 text-left text-sm text-ink hover:bg-subtle disabled:opacity-60"
          >
            {busy ? (
              <Spinner label="Signing out" />
            ) : (
              <LogOut className="size-4 text-ink-muted" aria-hidden />
            )}
            Sign out
          </button>
        </>
      )}
    </Popover>
  );
}
