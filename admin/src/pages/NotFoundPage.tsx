import { buttonStyles, StatusPage } from '@educonnect/ui';
import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <StatusPage
      code="404"
      title="Page not found"
      description="The page you opened does not exist or has moved."
      action={
        <Link to="/" className={buttonStyles()}>
          Go to overview
        </Link>
      }
    />
  );
}
