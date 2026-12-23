import { CircleAlert, Lock, SearchX, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { IconTile, type AccentTone } from './IconTile';

export interface StatusPageProps {
  code?: '404' | '403' | 'Error';
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  /** Icon and its colour; the code brings its own. */
  icon?: LucideIcon;
  tone?: AccentTone;
}

const byCode: Record<NonNullable<StatusPageProps['code']>, [LucideIcon, AccentTone]> = {
  '404': [SearchX, 'brand'],
  '403': [Lock, 'accent'],
  Error: [CircleAlert, 'danger'],
};

/** A message that takes the place of a page: not found, no access, not available. */
export function StatusPage({ code, title, description, action, icon, tone }: StatusPageProps) {
  const [codeIcon, codeTone] = byCode[code ?? 'Error'];
  return (
    <div className="flex min-h-[60vh] items-center justify-center py-4">
      <div className="flex w-full max-w-[min(36rem,calc(100vw-2rem))] flex-col items-center rounded-card border border-line/70 bg-linear-120 from-accent-soft via-surface to-brand-50 px-6 py-12 text-center shadow-card sm:px-10">
        <IconTile icon={icon ?? codeIcon} tone={tone ?? codeTone} size="lg" />
        {code ? <p className="mt-4 text-sm font-semibold text-ink-muted">{code}</p> : null}
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink sm:text-[1.75rem]">
          {title}
        </h1>
        {description ? <p className="mt-2 max-w-md text-sm text-ink-muted">{description}</p> : null}
        {action ? <div className="mt-6">{action}</div> : null}
      </div>
    </div>
  );
}
