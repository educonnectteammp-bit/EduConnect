import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { apiAnswers, mockApi, renderRoute } from './test/render';

describe('staff dashboard', () => {
  it('shows live API, database and schema status on the overview', async () => {
    mockApi({ '/api/v1/health': apiAnswers.healthy, '/api/v1/health/ready': apiAnswers.ready });
    renderRoute('/');

    expect(screen.getByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    const list = await screen.findByRole('list');
    expect(await within(list).findByText('EduConnect API')).toBeInTheDocument();
    expect(within(list).getByText('Database')).toBeInTheDocument();
    expect(within(list).getByText('Database schema')).toBeInTheDocument();
    expect(within(list).getAllByText('Operational')).toHaveLength(3);
  });

  it('explains when the database is not configured', async () => {
    mockApi({
      '/api/v1/health': apiAnswers.healthy,
      '/api/v1/health/ready': apiAnswers.notConfigured,
    });
    renderRoute('/system');

    expect(await screen.findByText('Not configured')).toBeInTheDocument();
    expect(screen.getByText('DATABASE_URL is not set on the server.')).toBeInTheDocument();
  });

  it('warns when the API cannot be reached', async () => {
    mockApi({});
    renderRoute('/');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The EduConnect API cannot be reached',
    );
  });

  it('only links to screens that exist', () => {
    mockApi({ '/api/v1/health': apiAnswers.healthy, '/api/v1/health/ready': apiAnswers.ready });
    renderRoute('/');
    const nav = screen.getAllByRole('navigation', { name: 'Main' })[0]!;
    const links = within(nav)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(links).toEqual(['/', '/system']);
  });

  it('renders a 404 page for unknown URLs', () => {
    mockApi({});
    renderRoute('/does-not-exist');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
