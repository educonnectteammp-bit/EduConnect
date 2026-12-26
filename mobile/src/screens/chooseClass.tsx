/** "My class" (A-195): an approved student whose email is verified and who is in no
 * class picks a semester, division and roll number; the college confirms. The same
 * rules as the web card (packages/screens/src/ChooseClassCard.tsx). */
import type { ClassChoiceSemester } from '@educonnect/api-client';
import { ApiClientError } from '@educonnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { Badge, Button, Callout, Card, Field, Row, SelectField, T } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/format';
import { useTheme } from '@/lib/theme';

export const MY_CLASS_KEY = ['me', 'class'] as const;
const KEY = MY_CLASS_KEY;

export function ChooseClassCard({ showEnrolled = false }: { showEnrolled?: boolean }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isStudent = user?.role === 'STUDENT' && !user.limited;
  const query = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api().myClass.get(signal),
    enabled: isStudent,
    // Read it again every time the card is shown, and keep checking while the
    // college has not answered: the decision is made on the admin site.
    refetchOnMount: 'always',
    refetchInterval: (q) => (q.state.data?.state === 'requested' ? 20_000 : false),
  });
  const { refetch } = query;
  useEffect(() => {
    if (!isStudent) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void refetch();
    });
    return () => sub.remove();
  }, [isStudent, refetch]);
  const withdraw = useMutation({
    mutationFn: () => api().myClass.withdraw(),
    // Also on failure: the college may have decided meanwhile.
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
  if (!isStudent || !query.data) return null;
  const state = query.data;
  if (state.state === 'enrolled' && !showEnrolled) return null;

  return (
    <Card title="My class" icon="school">
      {state.state === 'enrolled' && state.current_class ? (
        <T>
          You are in <T variant="strong">{state.current_class.semester}</T>, division{' '}
          <T variant="strong">{state.current_class.division}</T>, roll number{' '}
          <T variant="strong">{state.current_class.roll_no}</T>. To change it, ask the college
          office.
        </T>
      ) : null}
      {state.state === 'verify_email' ? (
        <Callout
          title="Verify your email first"
          detail="Once your email is verified (Settings → Email Verification), you can choose your class here."
        />
      ) : null}
      {state.state === 'requested' && state.request ? (
        <>
          <Row>
            <Badge dot label="Waiting for the college to confirm" tone="warning" />
          </Row>
          <T>
            You asked for <T variant="strong">{state.request.semester}</T>, division{' '}
            <T variant="strong">{state.request.division}</T>, roll number{' '}
            <T variant="strong">{state.request.roll_no}</T>. We&apos;ll tell you when the college
            confirms it.
          </T>
          {withdraw.isError ? <Problem text={errorMessage(withdraw.error)} /> : null}
          <Button
            label="Change my choice"
            variant="secondary"
            busy={withdraw.isPending}
            onPress={() => withdraw.mutate()}
          />
        </>
      ) : null}
      {state.state === 'choose' ? (
        <>
          {state.request?.status === 'rejected' ? (
            <Callout
              tone="warning"
              title="The college did not accept your last choice"
              detail={state.request.review_note ?? 'Choose again, or ask the college office.'}
            />
          ) : null}
          <ChooseForm semesters={state.semesters} />
        </>
      ) : null}
    </Card>
  );
}

function Problem({ text }: { text: string }) {
  const { c } = useTheme();
  return (
    <T color={c.danger} accessibilityRole="alert">
      {text}
    </T>
  );
}

function ChooseForm({ semesters }: { semesters: ClassChoiceSemester[] }) {
  const queryClient = useQueryClient();
  const [semester, setSemester] = useState('');
  const [division, setDivision] = useState('');
  const [roll, setRoll] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const send = useMutation({
    mutationFn: () =>
      api().myClass.request({
        semester_id: semester,
        division_id: division,
        roll_no: Number(roll),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
    onError: (error) => {
      if (error instanceof ApiClientError && error.details && typeof error.details === 'object') {
        const found: Record<string, string> = {};
        for (const [key, value] of Object.entries(error.details as Record<string, unknown>)) {
          found[key] = Array.isArray(value) ? String(value[0]) : String(value);
        }
        setErrors(found);
      }
    },
  });
  if (!semesters.length) {
    return (
      <T variant="muted">
        The college has not set up classes for your course yet. Ask the college office.
      </T>
    );
  }
  const divisions = semesters.find((s) => s.id === semester)?.divisions ?? [];
  return (
    <>
      <T variant="muted">
        You are not in a class yet. Choose yours; the college checks it before your attendance and
        marks start.
      </T>
      <SelectField
        label="Semester"
        value={semester}
        onChange={(value) => {
          setSemester(value);
          setDivision('');
        }}
        options={semesters.map((s) => ({ value: s.id, label: s.name }))}
        error={errors.semester_id}
      />
      <SelectField
        label="Division"
        value={division}
        disabled={!semester}
        onChange={setDivision}
        options={divisions.map((d) => ({ value: d.id, label: d.name }))}
        error={errors.division_id}
      />
      <Field
        label="Roll number"
        keyboardType="number-pad"
        maxLength={4}
        value={roll}
        onChangeText={(text) => setRoll(text.replace(/\D/g, ''))}
        error={errors.roll_no}
      />
      {send.isError && !Object.keys(errors).length ? (
        <Problem text={errorMessage(send.error)} />
      ) : null}
      <Button
        label="Send to the college"
        busy={send.isPending}
        onPress={() => {
          const found: Record<string, string> = {};
          if (!semester) found.semester_id = 'Choose your semester.';
          if (!division) found.division_id = 'Choose your division.';
          const n = Number(roll);
          if (!Number.isInteger(n) || n < 1) found.roll_no = 'Type your roll number.';
          setErrors(found);
          if (!Object.keys(found).length) send.mutate();
        }}
      />
    </>
  );
}
