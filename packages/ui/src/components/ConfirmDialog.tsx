import { CircleHelp, TriangleAlert } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Button } from './Button';
import { dialogStyles, useDialog } from './dialog';
import { IconTile } from './IconTile';
import { Frozen } from './Presence';

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  children?: ReactNode;
  /** Verb-first label naming the action, e.g. "Deactivate Priya Patil". */
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm(): void;
  onCancel(): void;
}

/**
 * Modal confirmation built on <dialog>: focus moves into it, Escape cancels, and
 * focus returns to the triggering control when it closes.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { ref, live, shown, run } = useDialog(open);
  const titleId = useId();

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      className={dialogStyles('sm')}
    >
      {shown ? (
        <Frozen key={run} live={live}>
          <div className="p-5 sm:p-6">
            <div className="flex items-start gap-4">
              <IconTile
                icon={tone === 'danger' ? TriangleAlert : CircleHelp}
                tone={tone === 'danger' ? 'danger' : 'brand'}
              />
              <div className="min-w-0 flex-1 pt-1.5">
                <h2 id={titleId} className="text-lg leading-snug font-semibold break-words">
                  {title}
                </h2>
                {children ? <div className="mt-2 text-sm text-ink-muted">{children}</div> : null}
              </div>
            </div>
            <div className="mt-6 flex flex-wrap justify-end gap-2 max-sm:[&>*]:flex-1">
              <Button variant="secondary" onClick={onCancel} disabled={busy}>
                {cancelLabel}
              </Button>
              <Button
                variant={tone === 'danger' ? 'danger' : 'primary'}
                loading={busy}
                onClick={onConfirm}
              >
                {confirmLabel}
              </Button>
            </div>
          </div>
        </Frozen>
      ) : null}
    </dialog>
  );
}
