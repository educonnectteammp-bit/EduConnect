import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

/** A list row that is one link: picture, title with its status, a line of detail. */
export function RowLink({
  to,
  leading,
  title,
  badges,
  detail,
}: {
  to: string;
  leading: ReactNode;
  title: string;
  badges?: ReactNode;
  detail: ReactNode;
}) {
  return (
    <li>
      <Link
        to={to}
        className="group flex items-center gap-3 px-5 py-3.5 transition-colors hover:bg-subtle/50 sm:gap-4"
      >
        {leading}
        <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          <span className="min-w-0 flex-1 basis-52">
            <span className="block text-sm font-medium break-words text-ink group-hover:underline">
              {title}
            </span>
            <span className="mt-0.5 block text-xs break-words text-ink-muted">{detail}</span>
          </span>
          {badges ? <span className="flex flex-wrap gap-1.5">{badges}</span> : null}
        </span>
        <ChevronRight className="size-5 shrink-0 text-ink-faint" aria-hidden />
      </Link>
    </li>
  );
}
