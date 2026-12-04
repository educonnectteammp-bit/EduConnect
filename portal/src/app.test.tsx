import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { apiAnswers, mockApi, renderRoute } from './test/render';

describe('parent & student portal', () => {
  it('shows that EduConnect is online when every check passes', async () => {
    mockApi({ '/api/v1/health': apiAnswers.healthy, '/api/v1/health/ready': apiAnswers.ready });
    renderRoute('/');

    expect(
      screen.getByRole('heading', { name: 'Stay informed about your college journey' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('EduConnect is online')).toBeInTheDocument();
  });

  it('points to the status page when a dependency is down', async () => {
    mockApi({
      '/api/v1/health': apiAnswers.healthy,
      '/api/v1/health/ready': apiAnswers.notConfigured,
    });
    renderRoute('/');

    const link = await screen.findByRole('link', { name: /Some services are unavailable/ });
    expect(link).toHaveAttribute('href', '/status');
  });

  it('shows a friendly error when the server cannot be reached', async () => {
    mockApi({});
    renderRoute('/');
    expect(await screen.findByRole('alert')).toHaveTextContent("We can't reach EduConnect");
  });

  it('lists live checks on the status page', async () => {
    mockApi({ '/api/v1/health': apiAnswers.healthy, '/api/v1/health/ready': apiAnswers.ready });
    renderRoute('/status');
    const list = await screen.findByRole('list');
    expect(await within(list).findAllByText('Operational')).toHaveLength(3);
  });

  it('renders a 404 page for unknown URLs', () => {
    mockApi({});
    renderRoute('/nope');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
