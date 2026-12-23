import type { ReactNode } from 'react';
import { cx } from '../utils/cx';
import { EmailText } from './EmailText';

export interface DescriptionItem {
  label: ReactNode;
  value: ReactNode;
}

const grids = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3' };

/**
 * Label/value pairs, e.g. details of a record or a status check. With `columns` the
 * pairs sit side by side with the label on top, which suits a full-width card.
 */
export function DescriptionList({
  items,
  columns,
}: {
  items: DescriptionItem[];
  columns?: keyof typeof grids;
}) {
  if (columns) {
    return (
      <dl className={cx('grid grid-cols-1 gap-x-6 gap-y-4', grids[columns])}>
        {items.map((item, index) => (
          <div key={index} className="min-w-0">
            <dt className="text-xs font-medium text-ink-muted">{item.label}</dt>
            <dd className="mt-0.5 text-sm break-words text-ink">
              <EmailText text={item.value} />
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <dl className="divide-y divide-line/70">
      {items.map((item, index) => (
        <div key={index} className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-3 sm:gap-4">
          <dt className="text-sm text-ink-muted">{item.label}</dt>
          <dd className="text-sm break-words text-ink sm:col-span-2">
            <EmailText text={item.value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
