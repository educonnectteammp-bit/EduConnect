import { ApiClientError, type StudentDetail } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Alert,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardBody,
  CardHeader,
  DescriptionList,
  EmptyState,
  PageHeader,
  Spinner,
  StatusPage,
  Table,
  Td,
  Th,
  Tr,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { divisionLabel, errorMessage, formatDate, statusTone, titleCase } from './format';
import { studentQueryKey } from './queryKeys';

export interface StudentRecordPageProps {
  studentId: string;
  /** Where "back" goes, e.g. "/students" for staff, "/" in the portal. */
  backTo: { to: string; label: string };
  /** Extra header actions from the host app, e.g. a link to attendance history. */
  actions?: ReactNode;
}

/**
 * One student's record. The API decides what is visible (404 when the student is
 * outside the viewer's scope, no guardian contacts for teachers).
 */
export function StudentRecordPage({ studentId, backTo, actions }: StudentRecordPageProps) {
  const { api } = useAuth();
  const student = useQuery({
    queryKey: studentQueryKey(studentId),
    queryFn: ({ signal }) => api.students.get(studentId, signal),
    retry: (count, error) => !(error instanceof ApiClientError && error.status < 500) && count < 1,
  });

  if (student.isPending) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Spinner label="Loading student record" />
      </div>
    );
  }

  if (student.isError) {
    if (student.error instanceof ApiClientError && student.error.status === 404) {
      return (
        <StatusPage
          code="404"
          title="Student not found"
          description="This student does not exist or is not in your records."
          action={
            <Link to={backTo.to} className={buttonStyles()}>
              {backTo.label}
            </Link>
          }
        />
      );
    }
    return (
      <Alert
        tone="danger"
        title="The student record could not be loaded"
        action={
          <Button variant="secondary" size="sm" onClick={() => void student.refetch()}>
            Try again
          </Button>
        }
      >
        {errorMessage(student.error)}
      </Alert>
    );
  }

  return <StudentRecord student={student.data} backTo={backTo} actions={actions} />;
}

export function StudentRecord({
  student,
  backTo,
  actions,
}: {
  student: StudentDetail;
  backTo: { to: string; label: string };
  actions?: ReactNode;
}) {
  const current = student.enrollments.find((e) => e.status === 'active') ?? student.enrollments[0];

  return (
    <>
      <Link
        to={backTo.to}
        className="mb-3 inline-block text-sm font-medium text-brand-700 hover:underline"
      >
        ← {backTo.label}
      </Link>
      <PageHeader
        title={student.full_name}
        description={`Enrollment no. ${student.enrollment_no} · ${student.course.name}`}
        actions={
          <span className="flex flex-wrap items-center gap-3">
            {actions}
            <Badge tone={statusTone(student.status)} dot>
              {titleCase(student.status)}
            </Badge>
          </span>
        }
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Details" />
          <CardBody className="py-1">
            <DescriptionList
              items={[
                { label: 'Course', value: `${student.course.name} (${student.course.code})` },
                {
                  label: 'Current class',
                  value: current
                    ? `${divisionLabel(current.division_name)} · Semester ${current.semester_number} · Roll ${current.roll_no}`
                    : 'Not enrolled this semester',
                },
                { label: 'Admission year', value: student.admission_year ?? '–' },
                { label: 'Date of birth', value: formatDate(student.date_of_birth) },
                { label: 'Email', value: student.email ?? '–' },
                { label: 'Phone', value: student.phone ?? '–' },
                {
                  label: 'Portal access',
                  value: student.has_portal_access ? 'Has a sign-in' : 'No sign-in yet',
                },
              ]}
            />
          </CardBody>
        </Card>

        {student.guardians ? (
          <Card>
            <CardHeader
              title="Parents and guardians"
              description="Who receives college notifications about this student."
            />
            {student.guardians.length === 0 ? (
              <EmptyState
                title="No guardians linked"
                description="The college office links guardians to students."
              />
            ) : (
              <ul className="divide-y divide-line">
                {student.guardians.map((guardian) => (
                  <li key={guardian.id} className="px-5 py-3">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                      {guardian.full_name}
                      <span className="font-normal text-ink-muted">
                        {titleCase(guardian.relationship)}
                      </span>
                      {guardian.is_primary ? <Badge tone="info">Primary</Badge> : null}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {guardian.phone}
                      {guardian.email ? ` · ${guardian.email}` : ''}
                      {guardian.receives_notifications ? '' : ' · Notifications off'}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ) : null}
      </div>

      <Card className="mt-6">
        <CardHeader title="Enrollment history" />
        {student.enrollments.length === 0 ? (
          <EmptyState title="No enrollments yet" />
        ) : (
          <Table caption="Enrollment history">
            <thead>
              <tr>
                <Th>Academic year</Th>
                <Th>Semester</Th>
                <Th>Division</Th>
                <Th>Roll no.</Th>
                <Th>Enrolled on</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {student.enrollments.map((enrollment) => (
                <Tr key={enrollment.id}>
                  <Td>{enrollment.academic_year}</Td>
                  <Td>{enrollment.semester_name}</Td>
                  <Td>{divisionLabel(enrollment.division_name)}</Td>
                  <Td className="tabular-nums">{enrollment.roll_no}</Td>
                  <Td>{formatDate(enrollment.enrolled_on)}</Td>
                  <Td>
                    <Badge tone={statusTone(enrollment.status)}>
                      {titleCase(enrollment.status)}
                    </Badge>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
