/** React Query keys shared by the screens and the apps (one place, no typos). */
export const sessionsQueryKey = ['auth', 'sessions'] as const;
export const studentQueryKey = (id: string) => ['students', id] as const;
