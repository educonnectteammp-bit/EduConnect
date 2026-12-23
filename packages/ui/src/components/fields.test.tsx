import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { CheckboxField } from './CheckboxField';
import { CodeInput } from './CodeInput';
import { ConfirmDialog } from './ConfirmDialog';
import { FileField } from './FileField';
import { Modal } from './Modal';
import { RadioGroup } from './RadioGroup';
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

describe('CodeInput', () => {
  function Harness() {
    const [value, setValue] = useState('');
    return (
      <>
        <CodeInput label="Code from the email" value={value} onChange={setValue} />
        <output>{value}</output>
      </>
    );
  }

  it('spreads a whole code over the boxes when it arrives at once (autofill)', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Digit 1 of 6'), { target: { value: '482913' } });
    expect(screen.getByRole('status')).toHaveTextContent('482913');
    expect(screen.getByLabelText('Digit 6 of 6')).toHaveValue('3');
    expect(screen.getByLabelText('Digit 6 of 6')).toHaveFocus();
  });

  it('goes back to the first box when the code is cleared', () => {
    function Clearing() {
      const [value, setValue] = useState('');
      return (
        <>
          <CodeInput value={value} onChange={setValue} />
          <button
            type="button"
            onClick={() => setValue('')}
            onMouseDown={(e) => e.preventDefault()}
          >
            clear
          </button>
        </>
      );
    }
    render(<Clearing />);
    fireEvent.change(screen.getByLabelText('Digit 1 of 6'), { target: { value: '111111' } });
    expect(screen.getByLabelText('Digit 6 of 6')).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'clear' }));
    expect(screen.getByLabelText('Digit 1 of 6')).toHaveFocus();
  });

  it('moves on as you type, replaces a digit typed over, and goes back on Backspace', async () => {
    render(<Harness />);
    await userEvent.type(screen.getByLabelText('Digit 1 of 6'), '12');
    expect(screen.getByLabelText('Digit 3 of 6')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('Digit 1 of 6'), { target: { value: '17' } });
    expect(screen.getByRole('status')).toHaveTextContent('72');
    await userEvent.click(screen.getByLabelText('Digit 3 of 6'));
    await userEvent.keyboard('{Backspace}');
    expect(screen.getByRole('status')).toHaveTextContent('7');
    expect(screen.getByLabelText('Digit 2 of 6')).toHaveFocus();
  });
});

describe('FileField', () => {
  it('ties its hint and its problem to the input, and gives back the chosen file', async () => {
    const onChange = vi.fn();
    render(
      <FileField
        id="certificate"
        label="Certificate"
        accept=".pdf"
        hint="PDF only."
        error="The file is empty."
        onChange={onChange}
      />,
    );
    const input = screen.getByLabelText('Certificate');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('PDF only. The file is empty.');
    const file = new File(['x'], 'income.pdf', { type: 'application/pdf' });
    await userEvent.upload(input, file);
    expect(onChange).toHaveBeenCalledWith(file);
  });
});

describe('RadioGroup', () => {
  const options = [
    { value: 'all', label: 'Import nothing', hint: 'Recommended.' },
    { value: 'valid', label: 'Skip bad rows' },
  ] as const;

  it('names the group, marks the choice and reports a new one', async () => {
    const onChange = vi.fn();
    render(<RadioGroup legend="With errors" options={options} value="all" onChange={onChange} />);
    expect(screen.getByRole('group', { name: 'With errors' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Import nothing/ })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: 'Skip bad rows' }));
    expect(onChange).toHaveBeenCalledWith('valid');
  });

  it('ties a problem to the group', () => {
    render(
      <RadioGroup
        legend="With errors"
        required
        error="Choose one."
        options={options}
        value={null}
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole('group')).toHaveAccessibleDescription('Choose one.');
    expect(screen.getByRole('alert')).toHaveTextContent('Choose one.');
  });
});
