import type { BrandProps } from './types';

export function Brand({ name, caption }: BrandProps) {
  return (
    <span className="flex items-center gap-2.5">
      <span
        aria-hidden
        className="flex size-8 items-center justify-center rounded-control bg-brand-700 text-sm font-bold text-gold-300"
      >
        {name.charAt(0)}
      </span>
      <span className="flex flex-col leading-tight">
        <span className="text-sm font-semibold text-ink">{name}</span>
        {caption ? <span className="text-xs text-ink-muted">{caption}</span> : null}
      </span>
    </span>
  );
}
