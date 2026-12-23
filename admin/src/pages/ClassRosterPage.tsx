import { ApiClientError } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { divisionLabel, errorMessage, statusTone, titleCase } from '@educonnect/screens';
import {
  Badge,
  buttonStyles,
  Card,
  CardHeader,
  ContentSkeleton,
  EmptyState,
  StatusPage,
  Table,
  Td,
  Th,
  Tr,
  ErrorState,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import { UsersRound } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { AdminHeader, PersonCell } from '../components/ListParts';

export function ClassRosterPage() {
  const { divisionId = '' } = useParams();
  const { api } = useAuth();
  const roster = useQuery({
    queryKey: ['divisions', divisionId, 'roster'],
    queryFn: ({ signal }) => api.divisions.roster(divisionId, signal),
    retry: (count, error) => !(error instanceof ApiClientError && error.status < 500) && count < 1,
  });

  // Until the class can name itself.
  const heading = (
    <AdminHeader
      crumbs={[{ label: 'My classes', to: '/classes' }, { label: 'Class' }]}
      title="Class"
    />
  );
  if (roster.isPending) {
    return (
      <>
        {heading}
        <ContentSkeleton label="Loading class" />
      </>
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
      <>
        {heading}
        <ErrorState
          title="The class could not be loaded"
          message={errorMessage(roster.error)}
          onRetry={() => void roster.refetch()}
        />
      </>
    );
  }

  const division = roster.data;
  const name = divisionLabel(division.name);
  const count = division.students.length;
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'My classes', to: '/classes' }, { label: name }]}
        hero
        title={`${name} · ${division.code}`}
        description={`${division.course_name} · Semester ${division.semester_number} · ${division.academic_year}`}
      />
      <Card>
        <CardHeader
          icon={UsersRound}
          tone="info"
          title="Students"
          description={`${count} student${count === 1 ? '' : 's'}, by roll number`}
        />
        {count === 0 ? (
          <EmptyState
            title="No students enrolled"
            description="Students appear here once enrolled in this division."
          />
        ) : (
          <Table caption={`Students of ${name}`}>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Roll no.</Th>
                <Th>Enrollment no.</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {division.students.map((student) => (
                <Tr key={student.id}>
                  <Td>
                    <PersonCell name={student.full_name} to={`/students/${student.id}`} />
                  </Td>
                  <Td className="tabular-nums">{student.roll_no}</Td>
                  <Td className="tabular-nums">{student.enrollment_no}</Td>
                  <Td>
                    <Badge tone={statusTone(student.status)} dot>
                      {titleCase(student.status)}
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
