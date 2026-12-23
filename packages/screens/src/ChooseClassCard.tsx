import type { ClassChoice } from '@educonnect/api-client';
import { ApiClientError } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  SelectField,
  TextField,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { School } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { myClassQueryKey } from './accountState';
import { errorMessage } from './format';

/**
 * "My class" (A-195): an approved student whose email is verified and who is in no
 * class picks a semester, division and roll number; the college confirms. Hidden for
 * everyone else, and once the student is in a class unless `showEnrolled`.
 */
export function ChooseClassCard({
  className,
  showEnrolled = false,
}: {
  className?: string;
  showEnrolled?: boolean;
}) {
  const { api, user } = useAuth();
  const queryClient = useQueryClient();
  const isStudent = user?.role === 'STUDENT' && !user.limited;
  const query = useQuery({
    queryKey: myClassQueryKey,
    queryFn: ({ signal }) => api.myClass.get(signal),
    enabled: isStudent,
    // The decision is made on the admin site: read it again when shown and while waiting.
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchInterval: (q) => (q.state.data?.state === 'requested' ? 20_000 : false),
  });
  const withdraw = useMutation({
    mutationFn: () => api.myClass.withdraw(),
    // Also on failure: the college may have decided meanwhile.
    onSettled: () => queryClient.invalidateQueries({ queryKey: myClassQueryKey }),
  });

  if (!isStudent || !query.data) return null;
  const state = query.data;
  if (state.state === 'enrolled' && !showEnrolled) return null;

  return (
    <Card className={className}>
      <CardHeader icon={School} title="My class" />
      <CardBody className="flex flex-col gap-4 text-sm">
        {state.state === 'enrolled' && state.current_class ? (
          <p>
            You are in <strong>{state.current_class.semester}</strong>, division{' '}
            <strong>{state.current_class.division}</strong>, roll number{' '}
            <strong>{state.current_class.roll_no}</strong>. To change it, ask the college office.
          </p>
        ) : null}
        {state.state === 'verify_email' ? (
          <Alert tone="info" title="Verify your email first">
            Once your email is verified, you can choose your class here. Use Email Verification on
            this page.
          </Alert>
        ) : null}
        {state.state === 'requested' && state.request ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="warning" dot>
                Waiting for the college to confirm
              </Badge>
            </div>
            <p>
              You asked for <strong>{state.request.semester}</strong>, division{' '}
              <strong>{state.request.division}</strong>, roll number{' '}
              <strong>{state.request.roll_no}</strong>. We&apos;ll tell you when the college
              confirms it.
            </p>
            {withdraw.isError ? (
              <p role="alert" className="text-danger">
                {errorMessage(withdraw.error)}
              </p>
            ) : null}
            <div>
              <Button
                variant="secondary"
                loading={withdraw.isPending}
                onClick={() => withdraw.mutate()}
              >
                Change my choice
              </Button>
            </div>
          </>
        ) : null}
        {state.state === 'choose' ? (
          <>
            {state.request?.status === 'rejected' ? (
              <Alert tone="warning" title="The college did not accept your last choice">
                {state.request.review_note ?? 'Choose again, or ask the college office.'}
              </Alert>
            ) : null}
            <ChooseForm semesters={state.semesters} />
          </>
        ) : null}
      </CardBody>
    </Card>
  );
}

function ChooseForm({
  semesters,
}: {
  semesters: { id: string; name: string; divisions: { id: string; name: string }[] }[];
}) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [semester, setSemester] = useState('');
  const [division, setDivision] = useState('');
  const [roll, setRoll] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const send = useMutation({
    mutationFn: (choice: ClassChoice) => api.myClass.request(choice),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: myClassQueryKey }),
    onError: (error) => {
      if (error instanceof ApiClientError && error.details) {
        const found: Record<string, string> = {};
        for (const [key, value] of Object.entries(error.details)) {
          found[key] = Array.isArray(value) ? String(value[0]) : String(value);
        }
        setErrors(found);
      }
    },
  });

  if (!semesters.length) {
    return (
      <p className="text-ink-muted">
        The college has not set up classes for your course yet. Ask the college office.
      </p>
    );
  }
  const divisions = semesters.find((s) => s.id === semester)?.divisions ?? [];

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!semester) found.semester_id = 'Choose your semester.';
    if (!division) found.division_id = 'Choose your division.';
    const rollNo = Number(roll);
    if (!Number.isInteger(rollNo) || rollNo < 1 || rollNo > 9999)
      found.roll_no = 'Type your roll number (1 to 9999).';
    setErrors(found);
    if (Object.keys(found).length) return;
    send.mutate({ semester_id: semester, division_id: division, roll_no: rollNo });
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      <p className="text-ink-muted">
        You are not in a class yet. Choose yours; the college checks it before your attendance and
        marks start.
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          label="Semester"
          placeholder="Choose"
          value={semester}
          onChange={(event) => {
            setSemester(event.target.value);
            setDivision('');
          }}
          options={semesters.map((s) => ({ value: s.id, label: s.name }))}
          error={errors.semester_id}
        />
        <SelectField
          label="Division"
          placeholder="Choose"
          value={division}
          disabled={!semester}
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
      {send.isError && !Object.keys(errors).length ? (
        <p role="alert" className="text-danger">
          {errorMessage(send.error)}
        </p>
      ) : null}
      <div>
        <Button type="submit" loading={send.isPending}>
          Send to the college
        </Button>
      </div>
    </form>
  );
}
