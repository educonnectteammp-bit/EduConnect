import type { ReactNode } from 'react';

export interface DescriptionItem {
  label: ReactNode;
  value: ReactNode;
}

/** Label/value pairs, e.g. details of a record or a status check. */
export function DescriptionList({ items }: { items: DescriptionItem[] }) {
  return (
    <dl className="divide-y divide-line">
      {items.map((item, index) => (
        <div key={index} className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-3 sm:gap-4">
          <dt className="text-sm text-ink-muted">{item.label}</dt>
          <dd className="text-sm text-ink sm:col-span-2 break-words">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
