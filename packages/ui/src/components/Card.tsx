import type { ComponentType, HTMLAttributes, ReactNode } from 'react';
import { cx } from '../utils/cx';
import { EmailText } from './EmailText';
import { IconTile, type AccentTone } from './IconTile';

/** White surface. Its first and last children follow the corners, so tables never poke
    out. A dialog kept inside a card has corners of its own. */
export function Card({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return (
    <section
      data-card
      className={cx(
        'min-w-0 rounded-card border border-line/70 bg-surface shadow-card [&>:first-child]:rounded-t-card [&>:has(+dialog:last-child)]:rounded-b-card [&>:last-child:not(dialog)]:rounded-b-card',
        className,
      )}
      {...rest}
    />
  );
}

export interface CardHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Optional icon in a pastel tile before the title. */
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  tone?: AccentTone;
  className?: string;
}

export function CardHeader({
  title,
  description,
  actions,
  icon,
  tone = 'brand',
  className,
}: CardHeaderProps) {
  return (
    <header
      className={cx('flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-3', className)}
    >
      {/* The basis keeps a long description from pushing the actions onto their own line;
          a title whose longest word does not fit beside them moves them down instead. */}
      <div
        className={cx(
          'flex max-w-full flex-1 gap-3',
          description ? 'basis-56 items-start sm:basis-48' : 'basis-32 items-center',
        )}
      >
        {icon ? <IconTile icon={icon} tone={tone} /> : null}
        <div className="min-w-0">
          <h2 className="text-[1.0625rem] leading-snug font-semibold break-words text-ink max-[22rem]:text-[0.9375rem]">
            {title}
          </h2>
          {description ? (
            <p className="mt-0.5 text-sm text-ink-muted">
              <EmailText text={description} />
            </p>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div className="flex max-w-full flex-wrap items-center gap-2 [&>a]:py-2">{actions}</div>
      ) : null}
    </header>
  );
}

export function CardBody({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('px-5 pt-3 pb-5', className)} {...rest} />;
}
