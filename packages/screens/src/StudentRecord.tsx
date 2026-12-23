import { ApiClientError, type StudentDetail } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Avatar,
  Badge,
  buttonStyles,
  Card,
  CardBody,
  CardHeader,
  ContentSkeleton,
  DescriptionList,
  PageHeader,
  PanelEmpty,
  PanelList,
  PanelRow,
  StatusPage,
  Table,
  Td,
  Th,
  Tr,
  ErrorState,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, GraduationCap, IdCard, UsersRound } from 'lucide-react';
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

  // Until the record can name its student.
  const heading = (
    <>
      <BackLink {...backTo} />
      <PageHeader title="Student record" />
    </>
  );
  if (student.isPending) {
    return (
      <>
        {heading}
        <ContentSkeleton label="Loading student record" />
      </>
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
      <>
        {heading}
        <ErrorState
          title="The student record could not be loaded"
          message={errorMessage(student.error)}
          onRetry={() => void student.refetch()}
        />
      </>
    );
  }

  return <StudentRecord student={student.data} backTo={backTo} actions={actions} />;
}

function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link
      to={to}
      className="mb-3 inline-flex min-h-6 items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline pointer-coarse:min-h-11"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {label}
    </Link>
  );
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
      <BackLink {...backTo} />
      <PageHeader
        variant="hero"
        leading={
          <Avatar name={student.full_name} size="lg" className="max-sm:size-12 max-sm:text-base" />
        }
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
      {/* Teachers get no guardian contacts, so the details then use the full width. */}
      <div className={student.guardians ? 'grid gap-4 lg:grid-cols-2' : undefined}>
        <Card>
          <CardHeader title="Details" icon={IdCard} />
          <CardBody className={student.guardians ? 'pb-3' : 'pt-1'}>
            <DescriptionList
              columns={student.guardians ? undefined : 3}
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
              icon={UsersRound}
              tone="accent"
            />
            {student.guardians.length === 0 ? (
              <PanelEmpty>
                No guardians linked. The college office links guardians to students.
              </PanelEmpty>
            ) : (
              <PanelList>
                {student.guardians.map((guardian) => (
                  <PanelRow
                    key={guardian.id}
                    leading={<Avatar name={guardian.full_name} />}
                    title={
                      <>
                        {guardian.full_name}{' '}
                        <span className="font-normal text-ink-muted">
                          {titleCase(guardian.relationship)}
                        </span>
                      </>
                    }
                    detail={`${guardian.phone}${guardian.email ? ` · ${guardian.email}` : ''}${
                      guardian.receives_notifications ? '' : ' · Notifications off'
                    }`}
                    trailing={guardian.is_primary ? <Badge tone="info">Primary</Badge> : undefined}
                  />
                ))}
              </PanelList>
            )}
          </Card>
        ) : null}
      </div>

      <Card className="mt-4">
        <CardHeader title="Enrollment history" icon={GraduationCap} tone="success" />
        {student.enrollments.length === 0 ? (
          <PanelEmpty>No enrollments yet.</PanelEmpty>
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
