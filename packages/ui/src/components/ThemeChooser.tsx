import { Monitor, Moon, Sun } from 'lucide-react';
import { useId, useState } from 'react';
import { getThemePreference, setThemePreference, type ThemePreference } from '../theme';
import { cx } from '../utils/cx';

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'Device', icon: Monitor },
];

/**
 * Light, dark or follow the device (ADR-051). A native radio group, so arrow keys
 * move between the three choices and screen readers announce the selection.
 */
export function ThemeChooser({
  className,
  hideLegend = false,
}: {
  className?: string;
  /** For a card that already says "Appearance" in its title. */
  hideLegend?: boolean;
}) {
  const [value, setValue] = useState<ThemePreference>(getThemePreference);
  const name = useId();
  return (
    <fieldset className={cx('min-w-0', className)}>
      <legend className={hideLegend ? 'sr-only' : 'mb-1.5 text-xs font-medium text-ink-muted'}>
        Appearance
      </legend>
      <div className="grid grid-cols-3 gap-1 rounded-control bg-subtle p-1">
        {OPTIONS.map(({ value: option, label, icon: Icon }) => (
          <label
            key={option}
            className={cx(
              'flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-[0.5rem] text-xs font-medium transition-colors pointer-coarse:h-11',
              'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-600',
              value === option
                ? 'bg-surface text-ink shadow-card'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            <input
              type="radio"
              name={name}
              value={option}
              checked={value === option}
              onChange={() => {
                setValue(option);
                setThemePreference(option);
              }}
              className="sr-only"
            />
            <Icon className="size-3.5" aria-hidden />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
