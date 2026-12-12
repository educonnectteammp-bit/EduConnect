import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { applyThemePreference } from '@educonnect/ui';
import './index.css';
import { createQueryClient } from './lib/api';
import { router } from './router';

// Before the first render, so a saved Light or Dark choice does not flash (ADR-051).
applyThemePreference();

const queryClient = createQueryClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
