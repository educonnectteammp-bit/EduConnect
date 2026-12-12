import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CheckboxField } from './CheckboxField';
import { ConfirmDialog } from './ConfirmDialog';
import { Modal } from './Modal';
import { SelectField } from './SelectField';
import { TextAreaField } from './TextAreaField';
import { TextField } from './TextField';

// Form fields and dialogs every screen builds on (Phase 11): validation errors must be
// tied to their field for screen readers, and dialogs must not close mid-save.

describe('TextField', () => {
  it('labels the input and ties its hint to it', () => {
    render(<TextField label="Email" hint="Your college email" />);
    const input = screen.getByLabelText('Email');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).toHaveAccessibleDescription('Your college email');
  });

  it('marks the input invalid and reads every error message', () => {
    render(<TextField label="Phone" error={['Enter 10 digits.', 'Digits only.']} />);
    const input = screen.getByLabelText('Phone');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter 10 digits. Digits only.');
  });

  it('passes typing through to the caller', async () => {
    const onChange = vi.fn();
    render(<TextField label="Name" onChange={onChange} />);
    await userEvent.type(screen.getByLabelText('Name'), 'Asha');
    expect(onChange).toHaveBeenCalledTimes(4);
  });
});

describe('SelectField', () => {
  it('offers a placeholder, the options and reports an error', async () => {
    const onChange = vi.fn();
    render(
      <SelectField
        label="Division"
        placeholder="Choose a division"
        options={[
          { value: 'a', label: 'CO3-A' },
          { value: 'b', label: 'CO3-B' },
        ]}
        value=""
        error="Choose a division."
        onChange={onChange}
      />,
    );
    const select = screen.getByLabelText('Division');
    expect(screen.getByRole('option', { name: 'Choose a division' })).toBeInTheDocument();
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAccessibleDescription('Choose a division.');
    await userEvent.selectOptions(select, 'b');
    expect(onChange).toHaveBeenCalled();
  });
});

describe('TextAreaField and CheckboxField', () => {
  it('label their controls and describe them', async () => {
    render(
      <>
        <TextAreaField label="Message" error="Write a message." />
        <CheckboxField label="Send an invitation" hint="Needs an email address" />
      </>,
    );
    expect(screen.getByLabelText('Message')).toHaveAttribute('aria-invalid', 'true');
    const box = screen.getByRole('checkbox', { name: 'Send an invitation' });
    expect(box).toHaveAccessibleDescription('Needs an email address');
    await userEvent.click(box);
    expect(box).toBeChecked();
  });
});

describe('Modal', () => {
  it('shows its title and closes from the close button', async () => {
    const onClose = vi.fn();
    render(
      <Modal open title="Add student" description="Fields marked * are required." onClose={onClose}>
        <p>Body</p>
      </Modal>,
    );
    expect(screen.getByRole('heading', { name: 'Add student' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('cannot be closed while a save is in flight', () => {
    render(
      <Modal open busy title="Add student" onClose={vi.fn()}>
        <p>Body</p>
      </Modal>,
    );
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
  });

  it('renders nothing inside while closed', () => {
    render(
      <Modal open={false} title="Add student" onClose={vi.fn()}>
        <p>Body</p>
      </Modal>,
    );
    expect(screen.queryByText('Body')).not.toBeInTheDocument();
  });
});

describe('ConfirmDialog', () => {
  it('names the action and reports confirm or cancel', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Deactivate Priya Patil?"
        confirmLabel="Deactivate Priya Patil"
        onConfirm={onConfirm}
        onCancel={onCancel}
      >
        Her sessions end at once.
      </ConfirmDialog>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate Priya Patil' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
