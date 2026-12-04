import type { ReactNode } from 'react';

export interface StatusPageProps {
  code?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}

/** Full-page message for 404s and route errors. */
export function StatusPage({ code, title, description, action }: StatusPageProps) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
      {code ? <p className="text-sm font-semibold text-brand-700">{code}</p> : null}
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">{title}</h1>
      {description ? <p className="mt-2 max-w-md text-sm text-ink-muted">{description}</p> : null}
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}
