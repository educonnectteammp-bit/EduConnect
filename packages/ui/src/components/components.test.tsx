import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Alert } from './Alert';
import { Badge } from './Badge';
import { Button } from './Button';
import { Card, CardBody, CardHeader } from './Card';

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
