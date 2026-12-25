import type { Assignment } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Button,
  Card,
  ConfirmDialog,
  DialogPresence,
  FilterBar,
  SelectField,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { AssignmentFormModal } from '../../components/AssignmentFormModal';
import { AdminHeader, QueryBlock } from '../../components/ListParts';
import { problemText, useListState } from '../../lib/admin';
import { useAcademicOptions } from '../../lib/useAcademicOptions';
import { AssignmentTable } from './TeachersPages';

/** Who teaches what: every teacher assignment, filterable by class and status. */
export function AssignmentsPage() {
  const { api, can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const options = useAcademicOptions();
  const list = useListState('', ['semester_id', 'division_id', 'active']);
  const active = (list.filters.active || 'true') as 'true' | 'false' | 'any';
  const [assigning, setAssigning] = useState(false);
  const [ending, setEnding] = useState<Assignment | null>(null);

  const query = {
    semester_id: list.filters.semester_id || undefined,
    division_id: list.filters.division_id || undefined,
    active,
  };
  const assignments = useQuery({
    queryKey: ['admin', 'assignments', query],
    queryFn: ({ signal }) => api.admin.assignments.list(query, signal),
  });

  const end = useMutation({
    mutationFn: (a: Assignment) => api.admin.assignments.end(a.id),
    onSuccess: async () => {
      setEnding(null);
      toast.success('Assignment ended');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (e) => {
      setEnding(null);
      toast.error('The assignment was not ended', problemText(e));
    },
  });

  const canManage = can('academics.manage');
  const divisions = (options.data?.divisions ?? []).filter(
    (d) => !list.filters.semester_id || d.semester_id === list.filters.semester_id,
  );

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'People' }, { label: 'Teaching assignments' }]}
        title="Teaching assignments"
        description="Teachers only see and work with the classes and subjects assigned here."
        actions={
          canManage ? (
            <Button
              leadingIcon={<Plus className="size-4" aria-hidden />}
              onClick={() => setAssigning(true)}
            >
              Assign teacher
            </Button>
          ) : null
        }
      />
      <Card>
        <FilterBar>
          <SelectField
            label="Semester"
            className="min-w-56"
            placeholder="All semesters"
            options={(options.data?.semesters ?? []).map((s) => ({
              value: s.id,
              label: `${s.course_code} · Semester ${s.number} · ${s.academic_year}`,
            }))}
            value={list.filters.semester_id}
            onChange={(e) => list.setFilters({ semester_id: e.target.value, division_id: '' })}
          />
          <SelectField
            label="Division"
            className="min-w-44"
            placeholder="All divisions"
            options={divisions.map((d) => ({ value: d.id, label: d.code }))}
            value={list.filters.division_id}
            onChange={(e) => list.setFilter('division_id', e.target.value)}
          />
          <SelectField
            label="Status"
            className="min-w-36"
            options={[
              { value: 'true', label: 'Active' },
              { value: 'false', label: 'Ended' },
              { value: 'any', label: 'All' },
            ]}
            value={active}
            onChange={(e) =>
              list.setFilter('active', e.target.value === 'true' ? '' : e.target.value)
            }
          />
        </FilterBar>
        <QueryBlock query={assignments} label="assignments">
          {(items) => (
            <AssignmentTable
              assignments={items}
              showTeacher
              onEnd={canManage ? setEnding : undefined}
            />
          )}
        </QueryBlock>
      </Card>

      <DialogPresence>
        {assigning ? (
          <AssignmentFormModal
            onClose={() => setAssigning(false)}
            onSaved={async () => {
              setAssigning(false);
              toast.success('Assignment created');
              await queryClient.invalidateQueries({ queryKey: ['admin'] });
            }}
          />
        ) : null}
      </DialogPresence>
      <ConfirmDialog
        open={ending !== null}
        title="End this assignment?"
        confirmLabel={ending ? `End ${ending.teacher_name}’s assignment` : 'End assignment'}
        busy={end.isPending}
        onConfirm={() => ending && end.mutate(ending)}
        onCancel={() => setEnding(null)}
      >
        {ending
          ? `${ending.teacher_name} loses access to ${ending.division_code}${ending.subject_code ? ` (${ending.subject_code})` : ''} from today. Past records are kept.`
          : null}
      </ConfirmDialog>
    </>
  );
}
