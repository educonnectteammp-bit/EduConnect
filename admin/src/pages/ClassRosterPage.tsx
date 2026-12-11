import { ApiClientError } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { divisionLabel, errorMessage, statusTone, titleCase } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  buttonStyles,
  Card,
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
import { Link, useParams } from 'react-router';

export function ClassRosterPage() {
  const { divisionId = '' } = useParams();
  const { api } = useAuth();
  const roster = useQuery({
    queryKey: ['divisions', divisionId, 'roster'],
    queryFn: ({ signal }) => api.divisions.roster(divisionId, signal),
    retry: (count, error) => !(error instanceof ApiClientError && error.status < 500) && count < 1,
  });

  if (roster.isPending) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Spinner label="Loading class" />
      </div>
    );
  }
  if (roster.isError) {
    if (roster.error instanceof ApiClientError && roster.error.status === 404) {
      return (
        <StatusPage
          code="404"
          title="Class not found"
          description="This division does not exist or is not assigned to you."
          action={
            <Link to="/classes" className={buttonStyles()}>
              Back to my classes
            </Link>
          }
        />
      );
    }
    return (
      <Alert
        tone="danger"
        title="The class could not be loaded"
        action={
          <Button variant="secondary" size="sm" onClick={() => void roster.refetch()}>
            Try again
          </Button>
        }
      >
        {errorMessage(roster.error)}
      </Alert>
    );
  }

  const division = roster.data;
  return (
    <>
      <Link
        to="/classes"
        className="mb-3 inline-block text-sm font-medium text-brand-700 hover:underline"
      >
        ← My classes
      </Link>
      <PageHeader
        title={`${divisionLabel(division.name)} · ${division.code}`}
        description={`${division.course_name} · Semester ${division.semester_number} · ${division.academic_year}`}
      />
      <Card>
        {division.students.length === 0 ? (
          <EmptyState
            title="No students enrolled"
            description="Students appear here once enrolled in this division."
          />
        ) : (
          <Table caption={`Students of ${divisionLabel(division.name)}`}>
            <thead>
              <tr>
                <Th className="w-24">Roll no.</Th>
                <Th>Name</Th>
                <Th>Enrollment no.</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {division.students.map((student) => (
                <Tr key={student.id}>
                  <Td className="tabular-nums">{student.roll_no}</Td>
                  <Td>
                    <Link
                      to={`/students/${student.id}`}
                      className="font-medium text-ink hover:text-brand-700 hover:underline"
                    >
                      {student.full_name}
                    </Link>
                  </Td>
                  <Td className="tabular-nums">{student.enrollment_no}</Td>
                  <Td>
                    <Badge tone={statusTone(student.status)}>{titleCase(student.status)}</Badge>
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
