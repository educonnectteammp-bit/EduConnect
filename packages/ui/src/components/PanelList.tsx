import { ChevronRight, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { EmailText } from './EmailText';
import { IconTile, type AccentTone } from './IconTile';

/** "View all" in a card's corner; the hidden text says what it opens. */
export function CardLink({ to, label, about }: { to: string; label: string; about?: string }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-9 items-center gap-0.5 rounded-control text-sm font-medium text-brand-700 hover:underline pointer-coarse:min-h-11"
    >
      {label}
      {about ? <span className="sr-only"> {about}</span> : null}
      <ChevronRight className="size-4" aria-hidden />
    </Link>
  );
}

/** One quiet sentence where a card's rows would be. */
export function PanelEmpty({ children }: { children: ReactNode }) {
  return <p className="px-5 pt-2 pb-6 text-sm text-ink-muted">{children}</p>;
}

/** The rows of a dashboard card. */
export function PanelList({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-line/70 pb-2">{children}</ul>;
}

/** One row: picture, two lines of text and something at the end. The title can be a link. */
export function PanelRow({
  leading,
  icon,
  tone,
  title,
  to,
  detail,
  trailing,
}: {
  leading?: ReactNode;
  icon?: LucideIcon;
  tone?: AccentTone;
  title: ReactNode;
  to?: string;
  detail?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <li className="relative flex items-center gap-3 px-5 py-3 transition-colors has-[a]:hover:bg-subtle/50">
      {leading ?? (icon ? <IconTile icon={icon} tone={tone} /> : null)}
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <div className="min-w-0 flex-1 basis-44">
          <p className="text-sm font-medium wrap-anywhere text-ink">
            {to ? (
              // The link covers the whole row, so the row is one large target.
              <Link to={to} className="after:absolute after:inset-0 hover:underline">
                {title}
              </Link>
            ) : (
              title
            )}
          </p>
          {detail ? (
            <p className="mt-0.5 text-xs break-words text-ink-muted">
              <EmailText text={detail} />
            </p>
          ) : null}
        </div>
        {trailing ? <div className="shrink-0 text-sm">{trailing}</div> : null}
      </div>
    </li>
  );
}
