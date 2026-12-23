import {
  Avatar,
  Breadcrumbs,
  buttonStyles,
  IconTile,
  PageHeader,
  ErrorState,
  type Crumb,
} from '@educonnect/ui';
import { errorMessage } from '@educonnect/screens';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { pageEntry } from '../nav';
import { UserPlus } from 'lucide-react';
import { ApiClientError } from '@educonnect/api-client';

/**
 * Breadcrumbs and page title, used by every portal page. The title repeats the menu's
 * icon; a page about one person shows their initials on the soft card instead.
 */
export function PortalHeader({
  crumbs,
  title,
  description,
  actions,
  person,
  hero = false,
}: {
  /** After "Home", which is always first. */
  crumbs: Crumb[];
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Full name of the person this page is about. */
  person?: string;
  /** Puts the title on the soft card (one notice, form or question). */
  hero?: boolean;
}) {
  const { pathname } = useLocation();
  const entry = pageEntry(pathname);
  return (
    <>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, ...crumbs]} />
      <PageHeader
        title={title}
        description={description}
        actions={actions}
        variant={hero || person ? 'hero' : 'plain'}
        leading={
          person ? (
            <Avatar name={person} size="lg" className="max-sm:size-12 max-sm:text-base" />
          ) : entry ? (
            <IconTile icon={entry.icon} tone={entry.tone} size="lg" className="max-sm:hidden" />
          ) : null
        }
      />
    </>
  );
}

/**
 * A page or card that failed to load, with a way to try again. Something that does not
 * exist (404) stays missing, so that offers no retry.
 */
export function LoadError({
  title,
  error,
  missing,
  retry,
}: {
  title: string;
  error: unknown;
  /** What a 404 means here, when the server's own message says less. */
  missing?: string;
  retry(): void;
}) {
  const gone = error instanceof ApiClientError && error.status === 404;
  return (
    <ErrorState
      title={title}
      message={(gone && missing) || errorMessage(error)}
      onRetry={gone ? undefined : retry}
    />
  );
}

/** Opens the link form on the settings page, where a parent asks for one more child. */
export function AddChildLink({ variant = 'secondary' }: { variant?: 'secondary' | 'ghost' }) {
  return (
    <Link to="/account#add-child" className={buttonStyles({ variant, size: 'sm' })}>
      <UserPlus className="size-4" aria-hidden />
      Add a child
    </Link>
  );
}

/** A link that looks like a small button, for the end of an alert or a card. */
export function ActionLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
      {children}
    </Link>
  );
}
