/* eslint-disable react-refresh/only-export-components -- the provider and its hook belong together */
import { CheckCircle2, CircleAlert, Info, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { IconTile } from './IconTile';

export type ToastTone = 'success' | 'danger' | 'info';

interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  description?: string;
}

export interface ToastApi {
  show(toast: Omit<ToastItem, 'id'>): void;
  success(title: string, description?: string): void;
  error(title: string, description?: string): void;
}

const ToastContext = createContext<ToastApi | null>(null);

const icons = { success: CheckCircle2, danger: CircleAlert, info: Info };
/**
 * Toast messages for the result of an action ("Teacher created"). Success and info
 * toasts are announced politely and disappear after 5 seconds; errors are announced
 * assertively and stay for 10 seconds. Every toast can be closed.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const show = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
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
        {toasts.map((toast) => {
          return (
            <div
              key={toast.id}
              role={toast.tone === 'danger' ? 'alert' : 'status'}
              className="pointer-events-auto flex w-full max-w-sm animate-rise items-start gap-3 rounded-tile border border-line-strong/50 bg-surface px-4 py-3 shadow-overlay"
            >
              <IconTile icon={icons[toast.tone]} tone={toast.tone} className="size-9" />
              <div className="min-w-0 flex-1 self-center">
                <p className="text-sm font-semibold text-ink">{toast.title}</p>
                {toast.description ? (
                  <p className="mt-0.5 text-sm text-ink-muted">{toast.description}</p>
                ) : null}
              </div>
              <button
                type="button"
                aria-label="Dismiss message"
                onClick={() => dismiss(toast.id)}
                className="-my-1 -mr-2 flex size-9 shrink-0 items-center justify-center rounded-control text-ink-muted hover:bg-subtle pointer-coarse:size-11"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>');
  return api;
}
