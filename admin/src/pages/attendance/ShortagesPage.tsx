import type { ShortageRow } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  SelectField,
  Table,
  Td,
  Th,
  Tr,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import { UserCheck } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { AdminHeader, QueryBlock } from '../../components/ListParts';
import {
  attendanceKeys,
  formatPercent,
  policySentence,
  useAttendanceOptions,
  type Choice,
} from '../../lib/attendance';

/**
 * Students below the college's minimum right now, calculated live from the records.
 * Administrators see overall attendance; teachers see overall for divisions they are
 * class teacher of and per subject for the subjects they teach.
 */
export function ShortagesPage() {
  const { api } = useAuth();
  const [params, setParams] = useSearchParams();
  const division = params.get('division') ?? '';
  const options = useAttendanceOptions();
  const query = { division_id: division || undefined };
  const shortages = useQuery({
    queryKey: attendanceKeys.shortages(query),
    queryFn: ({ signal }) => api.attendance.shortages(query, signal),
  });

  const divisions: Choice[] = [];
  for (const c of options.data?.classes ?? []) {
    if (!divisions.some((d) => d.value === c.division_id)) {
      divisions.push({
        value: c.division_id,
        label: `${c.division_code} · ${c.course_code} Sem ${c.semester_number} (${c.academic_year})`,
      });
    }
  }

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Attendance' }, { label: 'Shortages' }]}
        title="Attendance shortages"
        description={shortages.data ? policySentence(shortages.data.policy) : undefined}
      />
      <Card>
        <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-3">
          <SelectField
            label="Division"
            placeholder="All divisions"
            options={divisions}
            value={division}
            onChange={(e) =>
              setParams(e.target.value ? { division: e.target.value } : {}, { replace: true })
            }
          />
        </div>
        <QueryBlock query={shortages} label="attendance shortages">
          {(data) =>
            data.students.length === 0 ? (
              <EmptyState
                icon={<UserCheck className="size-5" aria-hidden />}
                title="No students are short of attendance"
                description={`Everyone with at least ${data.policy.min_sessions} counted lectures is at or above ${data.policy.threshold}%.`}
              />
            ) : (
              <>
                <CardHeader
                  title={`${data.student_count} student${data.student_count === 1 ? '' : 's'} · ${data.total} shortage${data.total === 1 ? '' : 's'}`}
                  description="Lowest first. Guardians are alerted automatically when a student falls below the minimum."
                />
                <ShortageTable rows={data.students} threshold={data.policy.threshold} />
              </>
            )
          }
        </QueryBlock>
      </Card>
    </>
  );
}

export function ShortageTable({ rows, threshold }: { rows: ShortageRow[]; threshold: number }) {
  return (
    <Table caption={`Students below ${threshold}% attendance`}>
      <thead>
        <tr>
          <Th>Student</Th>
          <Th>Class</Th>
          <Th>Measured on</Th>
          <Th className="text-right">Attended</Th>
          <Th className="text-right">Attendance</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <Tr key={`${r.student_id}:${r.subject_id ?? 'overall'}`}>
            <Td>
              <Link
                to={`/students/${r.student_id}`}
                className="font-medium text-brand-700 hover:underline"
              >
                {r.full_name}
              </Link>
              <span className="block text-xs text-ink-muted">{r.enrollment_no}</span>
            </Td>
            <Td>{r.division_code}</Td>
            <Td>{r.subject_code ? `${r.subject_code} · ${r.subject_name}` : 'Overall'}</Td>
            <Td className="text-right tabular-nums">
              {r.attended}/{r.counted}
            </Td>
            <Td className="text-right">
              <Badge tone="danger">{formatPercent(r.percentage)}</Badge>
            </Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}
