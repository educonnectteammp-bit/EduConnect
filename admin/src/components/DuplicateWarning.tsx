import type { DuplicateMatch } from '@educonnect/api-client';
import { formatDate } from '@educonnect/screens';
import { Alert } from '@educonnect/ui';
import { Link } from 'react-router';

/**
 * Shown when the API answers 409 possible_duplicate: the existing records that look
 * like the same person, so the admin can open one or confirm this is someone else.
 */
export function DuplicateWarning({
  message,
  matches,
  linkTo,
}: {
  message: string;
  matches: DuplicateMatch[];
  linkTo(match: DuplicateMatch): string;
}) {
  return (
    <Alert tone="warning" title="This may be a duplicate">
      <p>{message}</p>
      <ul className="mt-2 list-disc pl-5">
        {matches.map((match) => (
          <li key={match.id}>
            <Link to={linkTo(match)} target="_blank" className="font-medium underline">
              {match.full_name}
            </Link>
            {match.enrollment_no ? ` · ${match.enrollment_no}` : ''}
            {match.date_of_birth ? ` · born ${formatDate(match.date_of_birth)}` : ''}
            {match.phone ? ` · ${match.phone}` : ''}
            {match.status ? ` · ${match.status}` : ''}
          </li>
        ))}
      </ul>
      <p className="mt-2">If this is a different person, save again to confirm.</p>
    </Alert>
  );
}
