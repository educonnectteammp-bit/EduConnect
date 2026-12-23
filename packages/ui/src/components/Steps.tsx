import { cx } from '../utils/cx';

export interface StepsProps {
  /** Short names of the steps, in order. */
  steps: string[];
  /** 0-based index of the current step. */
  current: number;
}

/** "Step 2 of 3" with a bar per step, for forms split into short screens. */
export function Steps({ steps, current }: StepsProps) {
  return (
    <div className="mb-5">
      <p className="text-sm font-medium text-ink-muted">
        Step {current + 1} of {steps.length}: <span className="text-ink">{steps[current]}</span>
      </p>
      <ol className="mt-2 flex gap-1.5" aria-label="Progress">
        {steps.map((name, index) => (
          <li
            key={name}
            aria-current={index === current ? 'step' : undefined}
            className={cx(
              'h-1.5 flex-1 rounded-full',
              index < current ? 'bg-brand-700' : index === current ? 'bg-accent-strong' : 'bg-line',
            )}
          >
            <span className="sr-only">
              {name}
              {index < current ? ' (done)' : index === current ? ' (now)' : ''}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
