import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Alert } from './Alert';
import { Badge } from './Badge';
import { Button } from './Button';
import { Card, CardBody, CardHeader } from './Card';
import { EmailText } from './EmailText';
import { StatCard } from './StatCard';
import { TickBox } from './TickBox';

describe('Button', () => {
  it('calls onClick and defaults to type="button"', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveAttribute('type', 'button');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('is disabled and busy while loading, keeping its label', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Refresh
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Refresh' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('shows a tick and takes no more clicks once the work is done', async () => {
    const onClick = vi.fn();
    const { container } = render(
      <Button loading done onClick={onClick}>
        Logged in
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Logged in' });
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(button).not.toHaveAttribute('aria-busy');
    expect(container.querySelector('.animate-spin')).toBeNull();
    expect(container.querySelector('svg')).toBeInTheDocument();
  });
});

describe('Badge', () => {
  it('renders its label with the tone classes', () => {
    render(<Badge tone="success">Online</Badge>);
    expect(screen.getByText('Online')).toHaveClass('text-success');
  });
});

describe('Alert', () => {
  it('uses role="alert" for danger and role="status" otherwise', () => {
    const { rerender } = render(<Alert tone="danger" title="Failed" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Failed');
    rerender(<Alert tone="info" title="Heads up" />);
    expect(screen.getByRole('status')).toHaveTextContent('Heads up');
  });
});

describe('Card', () => {
  it('renders a heading and body', () => {
    render(
      <Card>
        <CardHeader title="Service status" description="API and database" />
        <CardBody>All good</CardBody>
      </Card>,
    );
    expect(screen.getByRole('heading', { name: 'Service status' })).toBeInTheDocument();
    expect(screen.getByText('All good')).toBeInTheDocument();
  });
});

describe('EmailText', () => {
  it('keeps the address whole for reading and copying, with a break allowed before the "@"', () => {
    const { container } = render(<EmailText text="+91 98000 00001 · asha.patil@college.example" />);
    expect(container).toHaveTextContent('+91 98000 00001 · asha.patil@college.example');
    expect(container.querySelector('wbr')?.nextSibling).toHaveTextContent('@');
  });

  it('leaves other text and elements as they are', () => {
    const { container, rerender } = render(<EmailText text="No email" />);
    expect(container.innerHTML).toBe('No email');
    rerender(<EmailText text={<b>Asha</b>} />);
    expect(container.innerHTML).toBe('<b>Asha</b>');
  });
});

describe('TickBox', () => {
  it('is named by its aria-label and reacts to a tap beside the box', async () => {
    const onChange = vi.fn();
    render(<TickBox aria-label="Select Asha Patil" onChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: 'Select Asha Patil' });
    await userEvent.click(box.parentElement as HTMLElement);
    expect(onChange).toHaveBeenCalledOnce();
    expect(box).toBeChecked();
  });
});

describe('StatCard', () => {
  it('shows an amount in crores smaller than a short number, so it stays on one line', () => {
    render(
      <>
        <StatCard label="Outstanding" value="₹2,46,80,000" />
        <StatCard label="Students" value="312" />
      </>,
    );
    expect(screen.getByText('₹2,46,80,000')).toHaveClass('text-base');
    expect(screen.getByText('312')).toHaveClass('text-[1.375rem]');
  });
});
