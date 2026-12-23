import { cx } from '../utils/cx';

const tones = [
  'bg-brand-50 text-brand-800',
  'bg-accent-soft text-accent-ink',
  'bg-info-soft text-info',
  'bg-success-soft text-success',
];

const sizes = {
  sm: 'size-8 text-xs',
  md: 'size-10 text-sm',
  lg: 'size-16 text-xl',
};

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return ((parts[0]?.[0] ?? '') + last).toUpperCase();
}

/** The same person always gets the same pastel; it carries no meaning. */
function toneOf(name: string) {
  let sum = 0;
  for (const char of name) sum = (sum + (char.codePointAt(0) ?? 0)) % 997;
  return tones[sum % tones.length];
}

/** A person's initials in a pastel circle. Decorative: always shown beside the name. */
export function Avatar({
  name,
  size = 'md',
  className,
}: {
  name: string;
  size?: keyof typeof sizes;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cx(
        'flex shrink-0 items-center justify-center rounded-full font-semibold select-none',
        sizes[size],
        toneOf(name),
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
