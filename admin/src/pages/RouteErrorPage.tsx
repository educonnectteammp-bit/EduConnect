import { Button, StatusPage } from '@educonnect/ui';
import { isRouteErrorResponse, useRouteError } from 'react-router';

/** Shown when a route throws while rendering or loading. */
export function RouteErrorPage() {
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;

  if (import.meta.env.DEV) console.error(error);

  return (
    <StatusPage
      code={notFound ? '404' : 'Error'}
      title={notFound ? 'Page not found' : 'This page could not be shown'}
      description={
        notFound
          ? 'The page you opened does not exist or has moved.'
          : 'Something went wrong while loading this page. Reload to try again.'
      }
      action={<Button onClick={() => window.location.reload()}>Reload page</Button>}
    />
  );
}
