import { rupees } from '@educonnect/screens';

/** How much of the fees is paid, as a bar with both amounts in words. */
export function FeeMeter({ paid, balance }: { paid: number; balance: number }) {
  const payable = paid + balance;
  if (payable <= 0) return null;
  const share = Math.min(100, Math.max(0, (paid / payable) * 100));
  return (
    <div>
      <div
        role="meter"
        aria-label="Fees paid"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share)}
        aria-valuetext={`${rupees(paid)} paid of ${rupees(payable)}`}
        className="h-3 overflow-hidden rounded-full bg-accent-soft"
      >
        <div
          className="h-full rounded-full bg-success fresh:reveal-x"
          style={{ width: `${share}%` }}
        />
      </div>
      <p className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-ink-muted tabular-nums">
        <span>{rupees(paid)} paid</span>
        <span>{rupees(balance)} still to pay</span>
      </p>
    </div>
  );
}
