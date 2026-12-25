import { cx } from '../utils/cx';

/**
 * Shared look of text boxes, selects and text areas, also for controls built in pages.
 * `outline-hidden` still draws an outline in Windows high contrast mode, where rings vanish.
 * Touch screens keep 16 px text at every width: iPhones and iPads zoom in on anything smaller.
 */
export function fieldStyles({
  invalid = false,
  className,
}: { invalid?: boolean; className?: string } = {}) {
  return cx(
    'w-full rounded-control border bg-surface text-base text-ink transition-[border-color,box-shadow] sm:text-sm pointer-coarse:text-base',
    'placeholder:text-ink-faint focus:ring-4 focus:outline-hidden',
    'disabled:cursor-not-allowed disabled:bg-subtle disabled:text-ink-muted',
    invalid
      ? 'border-danger focus:ring-danger/15'
      : 'border-line-strong focus:border-brand-600 focus:ring-brand-600/20',
    className,
  );
}
