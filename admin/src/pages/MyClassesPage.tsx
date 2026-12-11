import type { TeacherAssignment } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { divisionLabel, errorMessage } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Spinner,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import { GraduationCap } from 'lucide-react';
import { Link } from 'react-router';

const assignmentsQueryKey = ['teacher', 'assignments'] as const;

function useAssignments() {
  const { api } = useAuth();
  return useQuery({
    queryKey: assignmentsQueryKey,
    queryFn: ({ signal }) => api.teacher.assignments(signal),
  });
}

interface DivisionGroup {
  divisionId: string;
  title: string;
  subtitle: string;
  studentCount: number;
  roles: TeacherAssignment[];
}

function groupByDivision(assignments: TeacherAssignment[]): DivisionGroup[] {
  const groups = new Map<string, DivisionGroup>();
  for (const a of assignments) {
    const group = groups.get(a.division_id) ?? {
      divisionId: a.division_id,
      title: divisionLabel(a.division_name),
      subtitle: `${a.course_name} · Semester ${a.semester_number} · ${a.academic_year}`,
      studentCount: a.student_count,
      roles: [],
    };
    group.roles.push(a);
    groups.set(a.division_id, group);
  }
  return [...groups.values()];
}

function AssignmentList({ assignments }: { assignments: TeacherAssignment[] }) {
  const groups = groupByDivision(assignments);
  return (
    <ul className="divide-y divide-line">
      {groups.map((group) => (
        <li
          key={group.divisionId}
          className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4"
        >
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">{group.title}</p>
            <p className="text-xs text-ink-muted">{group.subtitle}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {group.roles.map((role) =>
                role.assignment_type === 'class_teacher' ? (
                  <Badge key={role.id} tone="info">
                    Class teacher
                  </Badge>
                ) : (
                  <Badge key={role.id}>
                    {role.subject_code} · {role.subject_name}
                  </Badge>
                ),
              )}
            </div>
          </div>
          <Link
            to={`/classes/${group.divisionId}`}
            className="text-sm font-medium text-brand-700 hover:underline"
            aria-label={`View students of ${group.title}`}
          >
            {group.studentCount} student{group.studentCount === 1 ? '' : 's'} →
          </Link>
        </li>
      ))}
    </ul>
  );
}

function AssignmentsBody() {
  const assignments = useAssignments();
  if (assignments.isPending) {
    return (
      <div className="flex justify-center p-8">
        <Spinner label="Loading your classes" />
      </div>
    );
  }
  if (assignments.isError) {
    return (
      <div className="p-5">
        <Alert
          tone="danger"
          title="Your classes could not be loaded"
          action={
            <Button variant="secondary" size="sm" onClick={() => void assignments.refetch()}>
              Try again
            </Button>
          }
        >
          {errorMessage(assignments.error)}
        </Alert>
      </div>
    );
  }
  if (assignments.data.length === 0) {
    return (
      <EmptyState
        icon={<GraduationCap className="size-5" aria-hidden />}
        title="No classes assigned yet"
        description="Your college administrator assigns divisions and subjects. They will appear here."
      />
    );
  }
  return <AssignmentList assignments={assignments.data} />;
}

/** Compact version for the overview. */
export function TeacherClassesCard() {
  return (
    <Card>
      <CardHeader
        title="My classes"
        actions={
          <Link to="/classes" className="text-sm font-medium text-brand-700 hover:underline">
            View all
          </Link>
        }
      />
      <AssignmentsBody />
    </Card>
  );
}

export function MyClassesPage() {
  return (
    <>
      <PageHeader
        title="My classes"
        description="Divisions where you teach a subject or are the class teacher. You can only see students of these divisions."
      />
      <Card>
        <AssignmentsBody />
      </Card>
    </>
  );
}
