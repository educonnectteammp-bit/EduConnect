import { Inbox } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../utils/cx';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  icon = <Inbox aria-hidden />,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div data-alone className={cx('flex flex-col items-center px-6 py-12 text-center', className)}>
      {icon ? (
        <div className="mb-4 flex size-14 items-center justify-center rounded-card bg-brand-50 text-brand-700 [&>svg]:size-6">
          {icon}
        </div>
      ) : null}
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      {description ? <p className="mt-1 max-w-sm text-sm text-ink-muted">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
