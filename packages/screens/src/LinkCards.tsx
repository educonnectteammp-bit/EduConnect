import {
  ApiClientError,
  type GuardianRelationship,
  type LinkedGuardian,
  type MyGuardians,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  ContentSkeleton,
  SelectField,
  TextAreaField,
  TextField,
  type Tone,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { errorMessage, formatDate, formatDateTime, titleCase } from './format';
import { guardiansQueryKey, linkCodeQueryKey, linkRequestsQueryKey } from './queryKeys';
import { RELATIONSHIP_OPTIONS } from './signupForm';

const STATUS_LABEL: Record<string, string> = {
  pending: 'Waiting for the college',
  approved: 'Linked',
  rejected: 'Not approved',
  withdrawn: 'Withdrawn',
};
const STATUS_TONE: Record<string, Tone> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
};

/** "Parent / Guardian Access" (S-63..S-70): the student's code, its expiry, and the
 * guardians already linked, with a way to ask the college to remove one. */
export function LinkCodeCard({ className }: { className?: string }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  const code = useQuery({
    queryKey: linkCodeQueryKey,
    queryFn: ({ signal }) => api.linkCode.get(signal),
  });
  const regenerate = useMutation({
    mutationFn: () => api.linkCode.regenerate(),
    onSuccess: (data) => {
      queryClient.setQueryData(linkCodeQueryKey, data);
      setConfirming(false);
    },
    onError: () => setConfirming(false),
  });

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard not available: the code is on screen */
    }
  }

  const live = code.data?.status === 'active' && code.data.code;
  return (
    <Card className={className}>
      <CardHeader
        title="Parent / Guardian Access"
        description="Give your code to a parent or guardian so they can link their EduConnect account to yours. The college approves every link."
      />
      <CardBody>
        {code.isPending ? (
          <ContentSkeleton />
        ) : code.isError ? (
          <Alert tone="danger">{errorMessage(code.error)}</Alert>
        ) : (
          <div className="flex flex-col gap-4">
            {live ? (
              <>
                <p
                  className="font-mono text-3xl font-semibold tracking-[0.3em] text-ink"
                  aria-label={`Your code is ${code.data.code!.split('').join(' ')}`}
                >
                  {code.data.code}
                </p>
                <p className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                  <Badge tone="success">Active</Badge>
                  Works until {formatDateTime(code.data.expires_at)}.
                </p>
              </>
            ) : (
              <Alert tone="warning" title="Your code has expired">
                Make a new code to link a parent or guardian. Codes work for {code.data.valid_hours}{' '}
                hours.
              </Alert>
            )}
            <p className="text-sm text-ink-muted">
              {code.data.linked_guardians} of {code.data.max_guardians} guardians linked. A new code
              stops the old one at once. You can make {code.data.generations_left} more today.
            </p>
            {regenerate.isError ? (
              <Alert tone="danger">{errorMessage(regenerate.error)}</Alert>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {live ? (
                <Button variant="secondary" onClick={() => void copy(code.data.code!)}>
                  {copied ? 'Copied' : 'Copy code'}
                </Button>
              ) : null}
              <Button
                variant={live ? 'ghost' : 'primary'}
                disabled={code.data.generations_left === 0}
                onClick={() => (live ? setConfirming(true) : regenerate.mutate())}
                loading={!live && regenerate.isPending}
              >
                Generate new code
              </Button>
            </div>
          </div>
        )}
        <GuardianList />
      </CardBody>
      <ConfirmDialog
        open={confirming}
        title="Make a new code?"
        confirmLabel="Generate new code"
        tone="primary"
        busy={regenerate.isPending}
        onConfirm={() => regenerate.mutate()}
        onCancel={() => setConfirming(false)}
      >
        Your current code will stop working. Links that are already approved stay in place.
      </ConfirmDialog>
    </Card>
  );
}

const REMOVAL_LABEL: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting for the college', tone: 'warning' },
  approved: { label: 'Removed', tone: 'success' },
  rejected: { label: 'Not removed', tone: 'danger' },
  cancelled: { label: 'Withdrawn', tone: 'neutral' },
};

/** Who is linked; ask the college to remove one (S-70). */
function GuardianList() {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState<LinkedGuardian | null>(null);
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const mine = useQuery({
    queryKey: guardiansQueryKey,
    queryFn: ({ signal }) => api.guardians.mine(signal),
  });
  const done = (data: MyGuardians) => queryClient.setQueryData(guardiansQueryKey, data);
  const request = useMutation({
    mutationFn: () => api.guardians.requestRemoval(removing!.parent_id, reason),
    onSuccess: (data) => {
      done(data);
      setRemoving(null);
      setReason('');
    },
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => api.guardians.withdrawRemoval(id),
    onSuccess: done,
  });
  if (mine.isPending) return <ContentSkeleton className="mt-6" />;
  if (mine.isError) return <Alert tone="danger">{errorMessage(mine.error)}</Alert>;
  const history = mine.data.removal_requests.filter((r) => r.status !== 'pending');
  return (
    <section className="mt-6 border-t border-line pt-4" aria-labelledby="guardians-heading">
      <h3 id="guardians-heading" className="text-sm font-semibold text-ink">
        Linked guardians
      </h3>
      {mine.data.guardians.length ? (
        <ul className="mt-2 divide-y divide-line" aria-label="Linked guardians">
          {mine.data.guardians.map((g) => (
            <li key={g.parent_id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink">
                  {g.name}{' '}
                  <span className="font-normal text-ink-muted">({titleCase(g.relationship)})</span>
                </p>
                <p className="text-xs text-ink-muted">
                  Linked {formatDate(g.linked_at)}
                  {g.is_primary ? ' · Main contact' : ''}
                  {g.has_login ? '' : ' · No EduConnect account'}
                </p>
              </div>
              {g.removal_request_id ? (
                <>
                  <Badge tone="warning">Removal asked</Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={withdraw.isPending && withdraw.variables === g.removal_request_id}
                    onClick={() => withdraw.mutate(g.removal_request_id!)}
                  >
                    Withdraw
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setRemoving(g)}>
                  Ask to remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-ink-muted">No guardian is linked to you yet.</p>
      )}
      {withdraw.isError ? <Alert tone="danger">{errorMessage(withdraw.error)}</Alert> : null}
      {history.length ? (
        <ul className="mt-3 space-y-1 text-xs text-ink-muted" aria-label="Earlier requests">
          {history.map((r) => (
            <li key={r.id}>
              Removal of {r.name}: {REMOVAL_LABEL[r.status]?.label ?? r.status}
              {r.decision_note ? ` (${r.decision_note})` : ''}
            </li>
          ))}
        </ul>
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        title={`Ask the college to remove ${removing?.name ?? ''}?`}
        confirmLabel="Send request"
        tone="primary"
        busy={request.isPending}
        onConfirm={() => (reason.trim() ? request.mutate() : setMissing(true))}
        onCancel={() => {
          setRemoving(null);
          setMissing(false);
          request.reset();
        }}
      >
        <p className="mb-3 text-sm">
          The college office checks every request. Until they decide, this guardian stays linked.
        </p>
        <TextAreaField
          label="Why should they be removed?"
          rows={3}
          maxLength={500}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setMissing(false);
          }}
          error={
            missing
              ? 'Tell the college why.'
              : request.isError
                ? errorMessage(request.error)
                : undefined
          }
        />
      </ConfirmDialog>
    </section>
  );
}

/** "Add another child": by admission number or the child's code; the college approves
 * the link (ADR-055, design v2). */
export function LinkChildCard({ className }: { className?: string }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<'admission_no' | 'code'>('admission_no');
  const [code, setCode] = useState('');
  const [relationship, setRelationship] = useState<GuardianRelationship | ''>('');
  const [submitted, setSubmitted] = useState(false);
  const [sent, setSent] = useState(false);
  const requests = useQuery({
    queryKey: linkRequestsQueryKey,
    queryFn: ({ signal }) => api.linkRequests.mine(signal),
  });
  const submit = useMutation({
    mutationFn: () =>
      api.linkRequests.submit(
        method === 'code' ? code.trim() : { admission_no: code.trim() },
        relationship,
      ),
    onSuccess: () => {
      setCode('');
      setRelationship('');
      setSubmitted(false);
      setSent(true);
      void queryClient.invalidateQueries({ queryKey: linkRequestsQueryKey });
    },
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => api.linkRequests.withdraw(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: linkRequestsQueryKey }),
  });

  const problems = {
    code:
      method === 'code'
        ? /^[1-9][0-9]{5}$/.test(code)
          ? null
          : 'Enter the 6-digit code.'
        : code.trim()
          ? null
          : 'Enter the admission number.',
    relationship: relationship ? null : 'Choose how you are related.',
  };
  const fieldErrors =
    submit.error instanceof ApiClientError
      ? submit.error.fieldErrors
      : ({} as Record<string, string[]>);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setSent(false);
    if (problems.code || problems.relationship) return;
    submit.mutate();
  }

  const generalError =
    submit.error && !(submit.error instanceof ApiClientError && submit.error.status === 422)
      ? errorMessage(submit.error)
      : null;

  return (
    <Card className={className}>
      <CardHeader
        title="Add a child"
        description="Use the admission number from your child's college ID card, or the 6-digit code in your child's EduConnect settings. The college checks each link."
      />
      <CardBody className="flex flex-col gap-5">
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
          {sent ? (
            <Alert tone="success">Request sent. You will be told when the college decides.</Alert>
          ) : null}
          {generalError ? <Alert tone="danger">{generalError}</Alert> : null}
          <TextField
            label={method === 'code' ? "Child's 6-digit code" : 'Admission number'}
            name="link-code"
            inputMode={method === 'code' ? 'numeric' : 'text'}
            maxLength={method === 'code' ? 6 : 50}
            value={code}
            onChange={(event) =>
              setCode(
                method === 'code' ? event.target.value.replace(/\D/g, '') : event.target.value,
              )
            }
            error={
              (fieldErrors.code ?? fieldErrors.admission_no)?.join(' ') ??
              (submitted ? problems.code : null)
            }
            labelAction={
              <button
                type="button"
                className="text-sm font-medium text-brand-700 hover:underline"
                onClick={() => {
                  setMethod(method === 'code' ? 'admission_no' : 'code');
                  setCode('');
                  submit.reset();
                }}
              >
                {method === 'code' ? 'Use admission number' : 'Use 6-digit code'}
              </button>
            }
          />
          <SelectField
            label="You are the child's"
            placeholder="Choose one"
            value={relationship}
            onChange={(event) => setRelationship(event.target.value as GuardianRelationship)}
            options={RELATIONSHIP_OPTIONS}
            error={submitted ? problems.relationship : null}
          />
          <Button type="submit" loading={submit.isPending} className="self-start">
            Send request
          </Button>
        </form>
        {requests.data?.length ? (
          <ul className="flex flex-col divide-y divide-line border-t border-line">
            {requests.data.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="text-sm">
                  <p className="font-medium text-ink">
                    {r.student_name ?? 'Student (shown once approved)'}
                  </p>
                  <p className="text-muted">
                    Sent {formatDate(r.created_at)}
                    {r.review_note ? ` · ${r.review_note}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>
                    {STATUS_LABEL[r.status] ?? r.status}
                  </Badge>
                  {r.status === 'pending' ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={withdraw.isPending && withdraw.variables === r.id}
                      onClick={() => withdraw.mutate(r.id)}
                    >
                      Withdraw
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </CardBody>
    </Card>
  );
}
