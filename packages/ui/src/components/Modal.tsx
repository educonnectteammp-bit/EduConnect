import { X } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { dialogStyles, useDialog, type DialogSize } from './dialog';
import { Frozen } from './Presence';

export interface ModalProps {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  /** Buttons row, e.g. Cancel + a verb-first primary action. */
  footer?: ReactNode;
  size?: DialogSize;
  /** While true, Escape and the close button do nothing (a save is in flight). */
  busy?: boolean;
  onClose(): void;
}

/**
 * Reusable modal dialog on <dialog>: the browser traps focus inside it, Escape
 * closes it, and focus returns to the control that opened it. The body scrolls
 * while the title and footer stay visible.
 */
export function Modal({
  open,
  title,
  description,
  children,
  footer,
  size = 'md',
  busy = false,
  onClose,
}: ModalProps) {
  const { ref, live, shown, run } = useDialog(open);
  const titleId = useId();
  const descriptionId = useId();

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      className={dialogStyles(size)}
    >
      {shown ? (
        <Frozen key={run} live={live}>
          <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
            <header className="flex items-start justify-between gap-4 px-5 pt-5 pb-3 sm:px-6 short:pt-3 short:pb-1">
              <div className="min-w-0">
                <h2 id={titleId} className="text-lg font-semibold">
                  {title}
                </h2>
                {description ? (
                  <p id={descriptionId} className="mt-0.5 text-sm text-ink-muted">
                    {description}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                aria-label="Close"
                disabled={busy}
                onClick={onClose}
                className="-mt-1.5 -mr-2 flex size-11 shrink-0 items-center justify-center rounded-control text-ink-muted transition hover:bg-subtle disabled:opacity-50"
              >
                <X className="size-5" aria-hidden />
              </button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-2 pb-5 sm:px-6">{children}</div>
            {footer ? (
              <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-4 sm:px-6 short:py-2 max-sm:[&>*]:flex-1">
                {footer}
              </footer>
            ) : null}
          </div>
        </Frozen>
      ) : null}
    </dialog>
  );
}
