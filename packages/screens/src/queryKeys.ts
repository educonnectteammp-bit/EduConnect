/** React Query keys shared by the screens and the apps (one place, no typos). */
export const sessionsQueryKey = ['auth', 'sessions'] as const;
export const studentQueryKey = (id: string) => ['students', id] as const;

/** The student's parent link code and the parent's link requests (ADR-055). */
export const linkCodeQueryKey = ['me', 'link-code'] as const;
/** The children linked to a parent, shared by the settings page and the portal's switcher. */
export const linkedStudentsQueryKey = ['portal', 'students'] as const;
export const linkRequestsQueryKey = ['me', 'link-requests'] as const;
export const guardiansQueryKey = ['me', 'guardians'] as const;
