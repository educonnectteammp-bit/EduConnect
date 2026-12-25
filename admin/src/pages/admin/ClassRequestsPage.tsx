import type { ClassRequest } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDateTime } from '@educonnect/screens';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardBody,
  DescriptionList,
  DialogPresence,
  EmptyState,
  ErrorState,
  FilterBar,
  SelectField,
  TableSkeleton,
  TextAreaField,
  TextField,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { School } from 'lucide-react';
import { useState } from 'react';
import { AdminHeader } from '../../components/ListParts';
import { FormModal } from '../../components/FormModal';
import { fieldErrorsOf, problemText } from '../../lib/admin';
import { useAcademicOptions } from '../../lib/useAcademicOptions';

type Status = ClassRequest['status'];
const STATUS_LABEL: Record<Status, string> = {
  pending: 'Waiting',
  approved: 'Accepted',
  rejected: 'Not accepted',
  withdrawn: 'Withdrawn',
};
const KEY = ['admin', 'class-requests'] as const;

/**
 * Class requests (A-195): students with a verified email who are in no class chose a
 * semester, division and roll number. Accept (and change anything first) or refuse.
 * Nothing reaches teachers' lists before it is accepted.
 */
export function ClassRequestsPage() {
  const { api } = useAuth();
  const [status, setStatus] = useState<Status>('pending');
  const [accepting, setAccepting] = useState<ClassRequest | null>(null);
  const [refusing, setRefusing] = useState<ClassRequest | null>(null);
  const requests = useQuery({
    queryKey: [...KEY, status],
    queryFn: ({ signal }) => api.classRequests.list(status, signal),
  });

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'People' }, { label: 'Class requests' }]}
        title="Class requests"
        description="Students who chose their own class. Check the semester, division and roll number, change them if needed, then accept."
      />
      <Card>
        <FilterBar>
          <SelectField
            label="Show"
            className="max-w-52"
            value={status}
            onChange={(event) => setStatus(event.target.value as Status)}
            options={(Object.keys(STATUS_LABEL) as Status[]).map((s) => ({
              value: s,
              label: STATUS_LABEL[s],
            }))}
          />
        </FilterBar>
        {requests.isPending ? (
          <TableSkeleton rows={4} columns={4} label="Loading class requests" />
        ) : requests.isError ? (
          <ErrorState
            title="The class requests could not be loaded"
            message={problemText(requests.error)}
            onRetry={() => void requests.refetch()}
          />
        ) : requests.data.length === 0 ? (
          <CardBody>
            <EmptyState
              icon={<School className="size-5" aria-hidden />}
              title={status === 'pending' ? 'No class requests waiting' : 'Nothing here'}
              description="A request appears when a student with a verified email chooses their class."
            />
          </CardBody>
        ) : (
          <ul className="divide-y divide-line">
            {requests.data.map((r) => (
              <li key={r.id} className="flex flex-col gap-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <Avatar name={r.full_name} />
                    <h3 className="text-base font-semibold text-ink">{r.full_name}</h3>
                    <Badge
                      tone={
                        r.status === 'pending'
                          ? 'warning'
                          : r.status === 'approved'
                            ? 'success'
                            : 'neutral'
                      }
                    >
                      {STATUS_LABEL[r.status]}
                    </Badge>
                  </div>
                  {r.status === 'pending' ? (
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" onClick={() => setRefusing(r)}>
                        Don&apos;t accept
                      </Button>
                      <Button onClick={() => setAccepting(r)}>Check and accept</Button>
                    </div>
                  ) : null}
                </div>
                <DescriptionList
                  columns={3}
                  items={[
                    { label: 'Admission number', value: r.enrollment_no },
                    { label: 'Course', value: r.course },
                    {
                      label: 'Class chosen',
                      value: `${r.semester}, division ${r.division}, roll number ${r.roll_no}`,
                    },
                    { label: 'Asked', value: formatDateTime(r.created_at) },
                    ...(r.reviewed_at
                      ? [
                          {
                            label: 'Decided',
                            value: `${formatDateTime(r.reviewed_at)}${
                              r.reviewed_by_name ? ` by ${r.reviewed_by_name}` : ''
                            }`,
                          },
                        ]
                      : []),
                    ...(r.review_note ? [{ label: 'Reason', value: r.review_note }] : []),
                  ]}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <DialogPresence>
        {accepting ? <AcceptModal request={accepting} onClose={() => setAccepting(null)} /> : null}
      </DialogPresence>
      <DialogPresence>
        {refusing ? <RefuseModal request={refusing} onClose={() => setRefusing(null)} /> : null}
      </DialogPresence>
    </>
  );
}

function AcceptModal({ request: r, onClose }: { request: ClassRequest; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const options = useAcademicOptions();
  const [semester, setSemester] = useState(r.semester_id);
  const [division, setDivision] = useState(r.division_id);
  const [roll, setRoll] = useState(String(r.roll_no));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const semesters = (options.data?.semesters ?? []).filter((s) => s.course_id === r.course_id);
  const divisions = (options.data?.divisions ?? []).filter((d) => d.semester_id === semester);
  const accept = useMutation({
    mutationFn: () => {
      const changes: { semester_id?: string; division_id?: string; roll_no?: number } = {};
      if (semester !== r.semester_id) changes.semester_id = semester;
      if (division !== r.division_id) changes.division_id = division;
      if (Number(roll) !== r.roll_no) changes.roll_no = Number(roll);
      if (changes.division_id && !changes.semester_id) changes.semester_id = semester;
      if (changes.semester_id && !changes.division_id) changes.division_id = division;
      return api.classRequests.approve(r.id, changes);
    },
    onSuccess: () => {
      toast.success(`${r.full_name} is now in the class.`);
      void queryClient.invalidateQueries({ queryKey: KEY });
      onClose();
    },
    onError: (error) => setErrors(fieldErrorsOf(error)),
  });
  return (
    <FormModal
      open
      title={`Accept ${r.full_name}'s class`}
      description="Change anything that is wrong before you accept. The student is added to the class and told."
      submitLabel="Accept"
      busy={accept.isPending}
      error={accept.isError && !Object.keys(errors).length ? problemText(accept.error) : null}
      onSubmit={() => {
        const found: Record<string, string> = {};
        if (!division) found.division_id = 'Choose a division.';
        const n = Number(roll);
        if (!Number.isInteger(n) || n < 1 || n > 9999) found.roll_no = 'Roll number 1 to 9999.';
        setErrors(found);
        if (!Object.keys(found).length) accept.mutate();
      }}
      onClose={onClose}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          label="Semester"
          value={semester}
          onChange={(event) => {
            setSemester(event.target.value);
            setDivision('');
          }}
          options={semesters.map((s) => ({
            value: s.id,
            label: `${s.name} (${s.academic_year})`,
          }))}
          error={errors.semester_id}
        />
        <SelectField
          label="Division"
          placeholder="Choose"
          value={division}
          onChange={(event) => setDivision(event.target.value)}
          options={divisions.map((d) => ({ value: d.id, label: d.name }))}
          error={errors.division_id}
        />
        <TextField
          label="Roll number"
          inputMode="numeric"
          value={roll}
          onChange={(event) => setRoll(event.target.value.replace(/\D/g, '').slice(0, 4))}
          error={errors.roll_no}
        />
      </div>
    </FormModal>
  );
}

function RefuseModal({ request: r, onClose }: { request: ClassRequest; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const refuse = useMutation({
    mutationFn: () => api.classRequests.reject(r.id, reason.trim() || undefined),
    onSuccess: () => {
      toast.success('Done. The student can choose again.');
      void queryClient.invalidateQueries({ queryKey: KEY });
      onClose();
    },
  });
  return (
    <FormModal
      open
      title={`Don't accept ${r.full_name}'s class?`}
      description="The student is told and can choose again. You can also put them in a class yourself from their student page."
      submitLabel="Don't accept"
      busy={refuse.isPending}
      error={refuse.isError ? problemText(refuse.error) : null}
      onSubmit={() => refuse.mutate()}
      onClose={onClose}
    >
      <TextAreaField
        label="Reason (the student sees it)"
        maxLength={500}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
    </FormModal>
  );
}
