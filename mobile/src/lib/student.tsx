/** Families: which linked student the screens show (a parent may have several). */
import type { PortalStudent } from '@educonnect/api-client';
import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';

interface StudentValue {
  students: PortalStudent[];
  selectedId: string | null;
  select(id: string): void;
  loading: boolean;
  error: unknown;
  refetch(): void;
}

const StudentContext = createContext<StudentValue | null>(null);

export function StudentProvider({ children }: { children: ReactNode }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ['portal', 'students'],
    queryFn: ({ signal }) => api().portal.students(signal),
  });
  const { data, isPending, error, refetch } = query;
  const value = useMemo<StudentValue>(() => {
    const students = data ?? [];
    const selectedId =
      chosen && students.some((s) => s.id === chosen) ? chosen : (students[0]?.id ?? null);
    return {
      students,
      selectedId,
      select: setChosen,
      loading: isPending,
      error,
      refetch: () => void refetch(),
    };
  }, [data, chosen, isPending, error, refetch]);
  return <StudentContext.Provider value={value}>{children}</StudentContext.Provider>;
}

export function useStudent(): StudentValue {
  const value = useContext(StudentContext);
  if (!value) throw new Error('useStudent outside StudentProvider');
  return value;
}

/** The portal dashboard for the selected student: one request feeds several tabs. */
export function useDashboard() {
  const { selectedId } = useStudent();
  return useQuery({
    queryKey: ['portal', 'dashboard', selectedId],
    queryFn: ({ signal }) => api().portal.dashboard(selectedId, signal),
    enabled: selectedId !== null,
  });
}
