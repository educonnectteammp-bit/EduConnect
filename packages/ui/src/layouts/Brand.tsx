import { GraduationCap } from 'lucide-react';
import type { BrandProps } from './types';

export function Brand({ name, caption }: BrandProps) {
  return (
    <span className="flex min-w-0 items-center gap-3 max-[22rem]:gap-2">
      <span
        aria-hidden
        className="flex size-10 shrink-0 items-center justify-center rounded-control bg-linear-to-br from-accent-base to-accent-strong text-[#25243a] shadow-card"
      >
        <GraduationCap className="size-5.5" strokeWidth={2.25} />
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-base font-semibold tracking-tight text-ink max-[22rem]:text-sm">
          {name}
        </span>
        {caption ? <span className="truncate text-xs text-ink-muted">{caption}</span> : null}
      </span>
    </span>
  );
}
