import { Alert, Button, Modal } from '@educonnect/ui';
import { useId, type FormEvent, type ReactNode } from 'react';

/**
 * A modal holding one form. The submit button sits in the modal footer and is tied
 * to the form with the form attribute, so Enter in any field submits it.
 */
export function FormModal({
  open,
  title,
  description,
  submitLabel,
  busy,
  error,
  size = 'md',
  onSubmit,
  onClose,
  children,
}: {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  /** Verb-first, e.g. "Create department". */
  submitLabel: string;
  busy: boolean;
  /** Problem not tied to one field (shown above the fields). */
  error?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  onSubmit(): void;
  onClose(): void;
  children: ReactNode;
}) {
  const formId = useId();
  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit();
  }
  return (
    <Modal
      open={open}
      title={title}
      description={description}
      size={size}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={busy}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-4">
        {error ? (
          <Alert tone="danger" title="Not saved">
            {error}
          </Alert>
        ) : null}
        {children}
      </form>
    </Modal>
  );
}
