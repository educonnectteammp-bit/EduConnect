import {
  Card,
  CardHeader,
  CardLink,
  ErrorState,
  PanelEmpty,
  Skeleton,
  type AccentTone,
} from '@educonnect/ui';
import type { UseQueryResult } from '@tanstack/react-query';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { problemText } from '../lib/admin';

/**
 * A dashboard card with its own request: one that fails shows its own message and
 * retry, and the rest of the page stays usable.
 */
export function PanelCard<T>({
  title,
  description,
  icon,
  tone,
  link,
  query,
  isEmpty,
  empty,
  children,
}: {
  title: string;
  description?: ReactNode;
  icon: LucideIcon;
  tone?: AccentTone;
  link?: { to: string; label: string; about?: string };
  query: UseQueryResult<T>;
  isEmpty?(data: T): boolean;
  empty: string;
  children(data: T): ReactNode;
}) {
  return (
    <Card className="flex flex-col">
      <CardHeader
        title={title}
        description={description}
        icon={icon}
        tone={tone}
        actions={link ? <CardLink {...link} /> : undefined}
      />
      {query.isPending ? (
        <div role="status" aria-label={`Loading ${title}`} className="space-y-4 px-5 pt-2 pb-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="size-10 rounded-full" />
              <Skeleton className="h-3.5 flex-1" />
            </div>
          ))}
        </div>
      ) : query.isError ? (
        <ErrorState
          compact
          className="px-5 pt-1 pb-5"
          message={problemText(query.error)}
          onRetry={() => void query.refetch()}
        />
      ) : isEmpty?.(query.data) ? (
        <PanelEmpty>{empty}</PanelEmpty>
      ) : (
        // Its own request has just been answered, so it does not wait for the cards before it.
        <div className="[--n:0] fresh:animate-fade">{children(query.data)}</div>
      )}
    </Card>
  );
}
