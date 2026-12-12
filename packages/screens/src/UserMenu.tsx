import { useAuth } from '@educonnect/api-client/react';
import { Spinner, ThemeChooser } from '@educonnect/ui';
import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { roleLabel } from './format';

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return (
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')
  ).toUpperCase();
}

/**
 * Profile menu: the signed-in user's initials and name open a small panel with the
 * account link and sign-out. A disclosure (button + panel), closed by Escape, a
 * click outside, or choosing an item; focus returns to the button.
 */
export function UserMenu() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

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
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Account menu for ${user.full_name}`}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-control px-1.5 py-1 hover:bg-subtle"
      >
        <span
          aria-hidden
          className="flex size-8 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-800"
        >
          {initials(user.full_name)}
        </span>
        <span className="hidden min-w-0 flex-col items-start text-left sm:flex">
          <span className="max-w-40 truncate text-sm font-medium text-ink">{user.full_name}</span>
          <span className="text-xs text-ink-muted">{roleLabel(user.role)}</span>
        </span>
        <ChevronDown className="size-4 text-ink-muted" aria-hidden />
      </button>
      {open ? (
        <div
          id={panelId}
          className="absolute right-0 z-40 mt-2 w-64 rounded-card border border-line bg-surface py-1 shadow-overlay"
        >
          <div className="border-b border-line px-4 py-3">
            <p className="truncate text-sm font-medium text-ink">{user.full_name}</p>
            <p className="truncate text-xs text-ink-muted">{user.email}</p>
            {user.institution ? (
              <p className="mt-1 truncate text-xs text-ink-faint">{user.institution.name}</p>
            ) : null}
          </div>
          <ThemeChooser className="border-b border-line px-4 py-3" />
          <Link
            to="/account"
            onClick={() => setOpen(false)}
            className="flex h-10 items-center gap-2 px-4 text-sm text-ink hover:bg-subtle"
          >
            <UserRound className="size-4 text-ink-muted" aria-hidden />
            Account and security
          </Link>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onSignOut()}
            className="flex h-10 w-full items-center gap-2 px-4 text-left text-sm text-ink hover:bg-subtle disabled:opacity-60"
          >
            {busy ? (
              <Spinner label="Signing out" />
            ) : (
              <LogOut className="size-4 text-ink-muted" aria-hidden />
            )}
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}
