/* eslint-disable react-refresh/only-export-components -- the provider and its hook belong together */
import { CheckCircle2, CircleAlert, Info, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cx } from '../utils/cx';
import { restOf } from '../utils/presence';
import { IconTile } from './IconTile';

export type ToastTone = 'success' | 'danger' | 'info';

interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  description?: string;
  /** Read or dismissed: fades out, then goes. */
  leaving?: boolean;
}

export interface ToastApi {
  show(toast: Omit<ToastItem, 'id' | 'leaving'>): void;
  success(title: string, description?: string): void;
  error(title: string, description?: string): void;
}

const ToastContext = createContext<ToastApi | null>(null);

const icons = { success: CheckCircle2, danger: CircleAlert, info: Info };

function ToastCard({
  toast,
  onDismiss,
  onGone,
}: {
  toast: ToastItem;
  onDismiss(id: number): void;
  onGone(id: number): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { id, tone, title, description, leaving = false } = toast;
  useLayoutEffect(() => {
    if (!leaving) return;
    const rest = restOf(ref.current);
    if (rest) void rest.then(() => onGone(id));
    else onGone(id);
  }, [leaving, id, onGone]);
  return (
    <div
      ref={ref}
      role={tone === 'danger' ? 'alert' : 'status'}
      inert={leaving}
      className={cx(
        'pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-tile border border-line-strong/50 bg-surface px-4 py-3 shadow-overlay',
        leaving ? 'animate-leave' : 'animate-rise',
      )}
    >
      <IconTile icon={icons[tone]} tone={tone} className="size-9" />
      <div className="min-w-0 flex-1 self-center">
        <p className="text-sm font-semibold text-ink">{title}</p>
        {description ? <p className="mt-0.5 text-sm text-ink-muted">{description}</p> : null}
      </div>
      <button
        type="button"
        aria-label="Dismiss message"
        onClick={() => onDismiss(id)}
        className="-my-1 -mr-2 flex size-9 shrink-0 items-center justify-center rounded-control text-ink-muted transition-colors hover:bg-subtle pointer-coarse:size-11"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/**
 * Toast messages for the result of an action ("Teacher created"). Success and info
 * toasts are announced politely and disappear after 5 seconds; errors are announced
 * assertively and stay for 10 seconds. Every toast can be closed.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const remove = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);
  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
  }, []);

  const show = useCallback(
    (toast: Omit<ToastItem, 'id' | 'leaving'>) => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-3), { ...toast, id }]);
      window.setTimeout(() => dismiss(id), toast.tone === 'danger' ? 10_000 : 5_000);
    },
    [dismiss],
  );

  const api = useMemo<ToastApi>(
    () => ({
      show,
      success: (title, description) => show({ tone: 'success', title, description }),
      error: (title, description) => show({ tone: 'danger', title, description }),
    }),
    [show],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 p-4 sm:items-end lg:bottom-0"
      >
        {toasts.map((toast) => (
          <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} onGone={remove} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>');
  return api;
}
