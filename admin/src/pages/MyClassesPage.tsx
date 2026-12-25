import type { TeacherAssignment } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { divisionLabel, errorMessage } from '@educonnect/screens';
import {
  Badge,
  Card,
  CardHeader,
  ContentSkeleton,
  EmptyState,
  PanelEmpty,
  PanelList,
  PanelRow,
  buttonStyles,
  ErrorState,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, ChevronRight, ClipboardCheck, GraduationCap, School, Users } from 'lucide-react';
import { Link } from 'react-router';
import { AdminHeader } from '../components/ListParts';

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
  course: string;
  academicYear: string;
  studentCount: number;
  roles: TeacherAssignment[];
}

function groupByDivision(assignments: TeacherAssignment[]): DivisionGroup[] {
  const groups = new Map<string, DivisionGroup>();
  for (const a of assignments) {
    const group = groups.get(a.division_id) ?? {
      divisionId: a.division_id,
      title: divisionLabel(a.division_name),
      course: `${a.course_name} · Semester ${a.semester_number}`,
      academicYear: a.academic_year,
      studentCount: a.student_count,
      roles: [],
    };
    group.roles.push(a);
    groups.set(a.division_id, group);
  }
  return [...groups.values()];
}

/** One card per division: the subjects taught there, and its students. */
function DivisionCard({ group }: { group: DivisionGroup }) {
  const { can } = useAuth();
  const subjects = group.roles.filter((r) => r.assignment_type === 'subject');
  const students = `${group.studentCount} student${group.studentCount === 1 ? '' : 's'}`;
  return (
    <Card className="flex h-full flex-col">
      <CardHeader
        icon={School}
        tone="brand"
        title={group.title}
        description={
          <>
            {group.course} · <span className="whitespace-nowrap">{group.academicYear}</span>
          </>
        }
        actions={
          subjects.length < group.roles.length ? (
            <Badge tone="info" dot>
              Class teacher
            </Badge>
          ) : undefined
        }
      />
      {subjects.length ? (
        <PanelList>
          {subjects.map((role) => (
            <PanelRow
              key={role.id}
              icon={BookOpen}
              tone="accent"
              title={`${role.subject_code} · ${role.subject_name}`}
              trailing={
                can('attendance.mark') ? (
                  <Link
                    to={`/attendance?division=${role.division_id}&subject=${role.subject_id}`}
                    className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                  >
                    <ClipboardCheck className="size-4" aria-hidden />
                    Take attendance
                    <span className="sr-only">
                      {' '}
                      for {role.subject_code}, {group.title}
                    </span>
                  </Link>
                ) : undefined
              }
            />
          ))}
        </PanelList>
      ) : (
        <PanelEmpty>You are the class teacher and teach no subject here.</PanelEmpty>
      )}
      <Link
        to={`/classes/${group.divisionId}`}
        aria-label={`View students of ${group.title}`}
        className="mt-auto flex min-h-12 items-center gap-2 rounded-b-card border-t border-line/70 px-5 py-3 text-sm font-medium text-brand-700 transition-colors hover:bg-brand-50/60"
      >
        <Users className="size-4" aria-hidden />
        <span className="flex-1">{students}</span>
        <ChevronRight className="size-4" aria-hidden />
      </Link>
    </Card>
  );
}

function AssignmentsBody() {
  const assignments = useAssignments();
  if (assignments.isPending) {
    return <ContentSkeleton label="Loading your classes" />;
  }
  if (assignments.isError) {
    return (
      <ErrorState
        title="Your classes could not be loaded"
        message={errorMessage(assignments.error)}
        onRetry={() => void assignments.refetch()}
      />
    );
  }
  if (assignments.data.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<GraduationCap className="size-5" aria-hidden />}
          title="No classes assigned yet"
          description="Your college administrator assigns divisions and subjects. They will appear here."
        />
      </Card>
    );
  }
  return (
    <ul className="grid gap-4 lg:grid-cols-2 fresh:stagger">
      {groupByDivision(assignments.data).map((group) => (
        <li key={group.divisionId}>
          <DivisionCard group={group} />
        </li>
      ))}
    </ul>
  );
}

export function MyClassesPage() {
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'My classes' }]}
        title="My classes"
        description="Divisions where you teach a subject or are the class teacher. You can only see students of these divisions."
      />
      <AssignmentsBody />
    </>
  );
}
