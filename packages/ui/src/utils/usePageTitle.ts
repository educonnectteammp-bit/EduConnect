import { useEffect } from 'react';

/**
 * Names the open page in the browser tab: "Attendance · EduConnect". Give it the page's own
 * name only, never a person's: titles stay in the browser history of shared computers.
 */
export function usePageTitle(page: string | undefined, app: string) {
  useEffect(() => {
    if (!page) return;
    const before = document.title;
    document.title = page.includes(app) ? page : `${page} · ${app}`;
    return () => {
      document.title = before;
    };
  }, [page, app]);
}
