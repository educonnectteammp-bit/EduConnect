import { PageSkeleton } from '@educonnect/ui';
import { lazy, Suspense, type ComponentType } from 'react';

/** A page component loaded on first use, with a skeleton while its code arrives. */
export function lazyPage(load: () => Promise<ComponentType>) {
  const Page = lazy(async () => ({ default: await load() }));
  return function LazyPage() {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <Page />
      </Suspense>
    );
  };
}
