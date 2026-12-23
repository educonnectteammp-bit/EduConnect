import { Avatar } from '@educonnect/ui';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

/** One of several linked students, as a card that opens their page. */
export function StudentLinkCard({
  to,
  name,
  enrollmentNo,
  children,
}: {
  to: string;
  name: string;
  enrollmentNo: string;
  children?: ReactNode;
}) {
  return (
    <Link
      to={to}
      className="group flex h-full items-center gap-4 rounded-card border border-line/70 bg-surface p-5 shadow-card transition duration-200 hover:-translate-y-0.5 hover:shadow-raised motion-reduce:hover:translate-y-0"
    >
      <Avatar name={name} size="lg" className="max-sm:size-12 max-sm:text-base" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold break-words text-ink">{name}</p>
        <p className="text-xs text-ink-muted">Enrollment no. {enrollmentNo}</p>
        {children}
      </div>
      <ChevronRight
        className="size-5 shrink-0 text-ink-faint group-hover:text-brand-700"
        aria-hidden
      />
    </Link>
  );
}
