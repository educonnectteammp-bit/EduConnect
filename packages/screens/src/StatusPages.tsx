import { Button, buttonStyles, StatusPage } from '@educonnect/ui';
import { isRouteErrorResponse, Link, useRouteError } from 'react-router';

const NOT_FOUND = {
  code: '404' as const,
  title: 'Page not found',
  description: 'The page you opened does not exist or has moved.',
};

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
      {...(notFound
        ? NOT_FOUND
        : {
            code: 'Error' as const,
            title: 'This page could not be shown',
            description: 'Something went wrong while loading this page. Reload to try again.',
          })}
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
