import { Button, buttonStyles, StatusPage } from '@educonnect/ui';
import { isRouteErrorResponse, Link, useRouteError } from 'react-router';

const NOT_FOUND = {
  code: '404' as const,
  title: 'Page not found',
  description: 'The page you opened does not exist or has moved.',
};

const NOT_LOADED = {
  code: 'Error' as const,
  title: 'This page could not be loaded',
  description:
    'The connection may have dropped, or EduConnect was updated while it was open. Check your connection and reload the page.',
};

const BROKEN = {
  code: 'Error' as const,
  title: 'This page could not be shown',
  description: 'Something went wrong while loading this page. Reload to try again.',
};

/** The code of a page did not arrive. Chromium, Firefox and Safari each word it differently. */
const notLoaded = (error: unknown) =>
  error instanceof Error &&
  /dynamically imported module|importing a module script|unable to preload/i.test(error.message);

/** Any address without a page of its own. */
export function NotFoundPage() {
  return (
    <StatusPage
      {...NOT_FOUND}
      action={
        <Link to="/" className={buttonStyles()}>
          Go to home
        </Link>
      }
    />
  );
}

/** Shown when a page fails while loading or drawing. The links load the app afresh. */
export function RouteErrorPage() {
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;

  if (import.meta.env.DEV) console.error(error);

  return (
    <StatusPage
      {...(notFound ? NOT_FOUND : notLoaded(error) ? NOT_LOADED : BROKEN)}
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => window.location.reload()}>Reload page</Button>
          <a href="/" className={buttonStyles({ variant: 'secondary' })}>
            Go to home
          </a>
        </div>
      }
    />
  );
}
