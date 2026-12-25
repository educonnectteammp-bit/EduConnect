import type {
  GuardianRemovalRow,
  GuardianRemovalStatus,
  LinkRequest,
  LinkRequestStatus,
  SignupRequest,
  SignupRequestStatus,
  SignupSettings,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDate, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  DescriptionList,
  DialogPresence,
  EmptyState,
  FilterBar,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { useState } from 'react';
import { FormModal } from '../../components/FormModal';
import { useAcademicOptions } from '../../lib/useAcademicOptions';
import { AdminHeader, PagedBody } from '../../components/ListParts';
import { fieldErrorsOf, problemText } from '../../lib/admin';

const ROLE_LABEL: Record<string, string> = {
  STUDENT: 'Student',
  PARENT: 'Parent',
  TEACHER: 'Teacher',
};
const RELATIONSHIP_LABEL: Record<string, string> = {
  father: 'Father',
  mother: 'Mother',
  guardian: 'Guardian',
  grandparent: 'Grandparent',
  sibling: 'Brother or sister',
  other: 'Other',
};

type Tab = 'accounts' | 'links' | 'removals';

export function SignupsPage() {
  const { can, user } = useAuth();
  const [tab, setTab] = useState<Tab>('accounts');
  const isAdmin = user?.role === 'COLLEGE_ADMIN' || user?.role === 'SUPER_ADMIN';
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'People' }, { label: 'Sign-up requests' }]}
        title="Sign-up requests"
        description="People who applied for an account, parents who asked to be linked to a student, and students who asked to remove a guardian. Anything listed here waits for your decision."
      />
      <div role="tablist" aria-label="Request type" className="mb-4 flex flex-wrap gap-2">
        {(
          [
            ['accounts', 'Accounts'],
            ['links', 'Parent links'],
            ['removals', 'Guardian removals'],
          ] as const
        ).map(([value, label]) => (
          <Button
            key={value}
            role="tab"
            aria-selected={tab === value}
            variant={tab === value ? 'tonal' : 'secondary'}
            onClick={() => setTab(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      {tab === 'accounts' ? (
        <AccountRequests />
      ) : tab === 'links' ? (
        <LinkRequests />
      ) : (
        <GuardianRemovals />
      )}
      {isAdmin && can('users.manage') ? <SignupSettingsCard /> : null}
    </>
  );
}

// ------------------------------------------------------------------ settings

function SignupSettingsCard() {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: ['admin', 'signups', 'settings'],
    queryFn: ({ signal }) => api.signups.settings(signal),
  });
  const save = useMutation({
    mutationFn: (change: Partial<SignupSettings>) => api.signups.updateSettings(change),
    onSuccess: (data, change) => {
      queryClient.setQueryData(['admin', 'signups', 'settings'], data);
      if ('signup_enabled' in change) {
        toast.success(
          data.signup_enabled ? 'New accounts are turned on.' : 'New accounts are turned off.',
        );
      } else if ('link_code_hours' in change) {
        toast.success('Parent link code validity saved.');
      } else {
        toast.success('Reminder settings saved.');
      }
    },
  });
  if (!settings.data) return null;
  const open = settings.data.signup_enabled;
  return (
    <Card className="mt-6">
      <CardHeader
        icon={UserPlus}
        tone="accent"
        title="New accounts"
        description="When this is on, students, parents and teachers of your college can create an account in the app, the portal and the staff app. They can log in at once; you approve each account here before it sees college data. Email verification is optional and separate."
      />
      <CardBody className="flex flex-col gap-4">
        <CheckboxField
          label="Let people create accounts"
          checked={open}
          disabled={save.isPending}
          onChange={(event) => save.mutate({ signup_enabled: event.target.checked })}
        />
        <ReminderSettings
          settings={settings.data}
          saving={save.isPending}
          onSave={(change) => save.mutate(change)}
        />
        <LinkCodeSetting
          key={settings.data.link_code_hours}
          hours={settings.data.link_code_hours}
          saving={save.isPending}
          onSave={(link_code_hours) => save.mutate({ link_code_hours })}
        />
        {save.isError ? (
          <Alert tone="danger" className="mt-4">
            {problemText(save.error)}
          </Alert>
        ) : null}
      </CardBody>
    </Card>
  );
}

const HOUR_FIELDS = [
  ['verification_first_after_hours', 'First reminder after (hours)'],
  ['verification_second_after_hours', 'Second reminder after (hours)'],
  ['verification_final_after_hours', 'Final reminder after (hours)'],
  ['verification_cooldown_hours', 'Wait between reminders (hours)'],
  ['verification_max_reminders', 'Most reminders per account'],
] as const;

type NumberSetting = (typeof HOUR_FIELDS)[number][0];

/** Automatic email-verification reminders (off by default; design v3). */
function ReminderSettings({
  settings,
  saving,
  onSave,
}: {
  settings: SignupSettings;
  saving: boolean;
  onSave(change: Partial<SignupSettings>): void;
}) {
  const [draft, setDraft] = useState<Record<NumberSetting, string>>(
    () =>
      Object.fromEntries(HOUR_FIELDS.map(([k]) => [k, String(settings[k])])) as Record<
        NumberSetting,
        string
      >,
  );
  const changed = HOUR_FIELDS.some(([k]) => draft[k] !== String(settings[k]));
  const bad = HOUR_FIELDS.some(([k]) => !/^[1-9][0-9]*$/.test(draft[k]));
  return (
    <fieldset className="flex flex-col gap-3 rounded-tile border border-line bg-subtle/40 p-4">
      <legend className="px-1 text-sm font-medium text-ink">Email verification reminders</legend>
      <CheckboxField
        label="Send automatic reminders to accounts with an unverified email"
        hint="Off by default. Reminders stop once the email is verified, and never go to someone who turned off email messages."
        checked={settings.verification_auto_reminders}
        disabled={saving}
        onChange={(event) => onSave({ verification_auto_reminders: event.target.checked })}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        {HOUR_FIELDS.map(([key, label]) => (
          <TextField
            key={key}
            label={label}
            inputMode="numeric"
            value={draft[key]}
            onChange={(event) =>
              setDraft((d) => ({ ...d, [key]: event.target.value.replace(/\D/g, '') }))
            }
          />
        ))}
      </div>
      <p className="text-xs text-ink-muted">
        Hours 1 to 720, at most 10 reminders, and the three automatic reminders in order. The limits
        also apply to reminders you send by hand.
      </p>
      <div>
        <Button
          variant="secondary"
          disabled={!changed || bad}
          loading={saving}
          onClick={() =>
            onSave(Object.fromEntries(HOUR_FIELDS.map(([k]) => [k, Number(draft[k])])))
          }
        >
          Save reminder settings
        </Button>
      </div>
    </fieldset>
  );
}

/** How long a student's parent link code works (S-65). */
function LinkCodeSetting({
  hours,
  saving,
  onSave,
}: {
  hours: number;
  saving: boolean;
  onSave(hours: number): void;
}) {
  const [draft, setDraft] = useState(String(hours));
  const value = Number(draft);
  const bad = !/^[0-9]+$/.test(draft) || value < 1 || value > 168;
  return (
    <fieldset className="flex flex-col gap-3 rounded-tile border border-line bg-subtle/40 p-4">
      <legend className="px-1 text-sm font-medium text-ink">Parent link codes</legend>
      <TextField
        label="A student's code works for (hours)"
        className="max-w-60"
        inputMode="numeric"
        value={draft}
        hint="1 to 168 hours (a week). New codes use the new time; students can make 5 codes a day."
        error={draft && bad ? 'Use 1 to 168 hours.' : undefined}
        onChange={(event) => setDraft(event.target.value.replace(/\D/g, ''))}
      />
      <div>
        <Button
          variant="secondary"
          disabled={bad || value === hours}
          loading={saving}
          onClick={() => onSave(value)}
        >
          Save code validity
        </Button>
      </div>
    </fieldset>
  );
}

// ------------------------------------------------------------------ accounts

const STATUS_WORDS: Record<string, string> = { needs_info: 'Asked for more information' };

function StatusFilter<S extends string>({
  value,
  options,
  onChange,
}: {
  value: S;
  options: S[];
  onChange(value: S): void;
}) {
  return (
    <SelectField
      label="Show"
      className="max-w-52"
      value={value}
      onChange={(event) => onChange(event.target.value as S)}
      options={options.map((o) => ({
        value: o,
        label: STATUS_WORDS[o] ?? o[0]!.toUpperCase() + o.slice(1),
      }))}
    />
  );
}

function AccountRequests() {
  const { api } = useAuth();
  const [status, setStatus] = useState<SignupRequestStatus>('pending');
  const [page, setPage] = useState(1);
  const [approving, setApproving] = useState<SignupRequest | null>(null);
  const [rejecting, setRejecting] = useState<SignupRequest | null>(null);
  const [asking, setAsking] = useState<SignupRequest | null>(null);
  const requests = useQuery({
    queryKey: ['admin', 'signups', 'accounts', status, page],
    queryFn: ({ signal }) => api.signups.list({ status, page }, signal),
    placeholderData: keepPreviousData,
  });
  return (
    <Card>
      <FilterBar>
        <StatusFilter
          value={status}
          options={['pending', 'approved', 'needs_info', 'rejected']}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        />
      </FilterBar>
      <PagedBody<SignupRequest>
        query={requests}
        label="sign-up requests"
        columns={4}
        isFiltered={false}
        onClear={() => setStatus('pending')}
        onPageChange={setPage}
        empty={
          <EmptyState
            icon={<UserPlus className="size-5" aria-hidden />}
            title={status === 'pending' ? 'No applications waiting' : `No ${status} applications`}
            description="Applications appear here once someone creates an account for your college."
          />
        }
      >
        {(items) => (
          <ul className="divide-y divide-line">
            {items.map((r) => (
              <AccountRow
                key={r.id}
                request={r}
                onApprove={() => setApproving(r)}
                onReject={() => setRejecting(r)}
                onAsk={() => setAsking(r)}
              />
            ))}
          </ul>
        )}
      </PagedBody>
      <DialogPresence>
        {approving ? <ApproveModal request={approving} onClose={() => setApproving(null)} /> : null}
      </DialogPresence>
      <DialogPresence>
        {rejecting ? (
          <RejectModal
            title={`Reject ${rejecting.full_name}'s application?`}
            onSubmit={(reason) => api.signups.reject(rejecting.id, reason)}
            onClose={() => setRejecting(null)}
          />
        ) : null}
      </DialogPresence>
      <DialogPresence>
        {asking ? <AskInfoModal request={asking} onClose={() => setAsking(null)} /> : null}
      </DialogPresence>
    </Card>
  );
}

function AskInfoModal({ request: r, onClose }: { request: SignupRequest; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const ask = useMutation({
    mutationFn: () => api.signups.requestInfo(r.id, message.trim()),
    onSuccess: () => {
      toast.success('Sent. The person was told by email what to correct.');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'signups'] });
      onClose();
    },
  });
  return (
    <FormModal
      open
      title={`Ask ${r.full_name} for more information`}
      description="Say what is missing or wrong. They keep their account, see your question on their home page and answer there; the request then comes back here."
      submitLabel="Send"
      busy={ask.isPending}
      error={ask.isError ? problemText(ask.error) : null}
      onSubmit={() => {
        setSubmitted(true);
        if (message.trim()) ask.mutate();
      }}
      onClose={onClose}
    >
      <TextAreaField
        label="What do you need?"
        maxLength={500}
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        error={submitted && !message.trim() ? 'Write what you need from them.' : null}
      />
    </FormModal>
  );
}

function AccountRow({
  request: r,
  onApprove,
  onReject,
  onAsk,
}: {
  request: SignupRequest;
  onApprove(): void;
  onReject(): void;
  onAsk(): void;
}) {
  const d = r.details;
  const items = [
    { label: 'Email', value: r.email },
    ...(r.phone ? [{ label: 'Phone', value: r.phone }] : []),
    ...(d.enrollment_no ? [{ label: 'Admission number', value: d.enrollment_no }] : []),
    ...(d.date_of_birth ? [{ label: 'Date of birth', value: formatDate(d.date_of_birth) }] : []),
    ...(d.employee_no
      ? [
          {
            label: 'Employee number',
            value: r.employee_no_taken ? `${d.employee_no} (already used)` : d.employee_no,
          },
        ]
      : []),
    ...(r.department_name ? [{ label: 'Department', value: r.department_name }] : []),
    ...(d.designation ? [{ label: 'Designation', value: d.designation }] : []),
    ...(d.occupation ? [{ label: 'Occupation', value: d.occupation }] : []),
    { label: 'Applied', value: formatDateTime(r.created_at) },
    ...(r.reviewed_at
      ? [
          {
            label: 'Decided',
            value: `${formatDateTime(r.reviewed_at)}${r.reviewed_by_name ? ` by ${r.reviewed_by_name}` : ''}`,
          },
        ]
      : []),
    ...(r.review_note
      ? [
          {
            label: r.status === 'needs_info' || r.applicant_reply ? 'College asked' : 'Reason',
            value: r.review_note,
          },
        ]
      : []),
    ...(r.applicant_reply
      ? [
          {
            label: 'Their answer',
            value: `${r.applicant_reply}${r.replied_at ? ` (${formatDateTime(r.replied_at)})` : ''}`,
          },
        ]
      : []),
  ];
  return (
    <li className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
          <Avatar name={r.full_name} />
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-ink">{r.full_name}</h3>
            <Badge tone="info">{ROLE_LABEL[r.role] ?? r.role}</Badge>
            {r.status === 'pending' ? (
              r.email_verified ? (
                <Badge tone="success">Email verified</Badge>
              ) : (
                <Badge tone="warning">Email not verified yet</Badge>
              )
            ) : null}
            {r.status === 'pending' && r.applicant_reply ? (
              <Badge tone="success">Answered your question</Badge>
            ) : null}
            {r.pending_links ? (
              <Badge tone="neutral">
                {r.pending_links} link request{r.pending_links === 1 ? '' : 's'}
              </Badge>
            ) : null}
          </div>
        </div>
        {r.status === 'pending' ? (
          <div className="flex flex-wrap gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-[auto_minmax(0,1fr)] max-[22rem]:grid-cols-1 max-sm:[&>:last-child]:col-span-full">
            <Button variant="secondary" onClick={onReject}>
              Reject
            </Button>
            <Button variant="secondary" onClick={onAsk}>
              Ask for more information
            </Button>
            <Button onClick={onApprove}>Approve</Button>
          </div>
        ) : (
          <Badge
            tone={
              r.status === 'approved' ? 'success' : r.status === 'needs_info' ? 'warning' : 'danger'
            }
          >
            {r.status === 'approved'
              ? r.auto_approved
                ? 'Approved automatically (before v3)'
                : 'Approved'
              : r.status === 'needs_info'
                ? 'Asked for more information'
                : 'Rejected'}
          </Badge>
        )}
      </div>
      <DescriptionList columns={3} items={items} />
      {r.status === 'pending' && r.role === 'STUDENT' ? <StudentMatchNote request={r} /> : null}
    </li>
  );
}

function StudentMatchNote({ request: r }: { request: SignupRequest }) {
  const matches = r.student_matches ?? [];
  // No record yet: approving creates one (course and admission number in the dialog).
  if (!matches.length) return null;
  return (
    <Alert
      tone={matches.some((m) => !m.name_matches) ? 'warning' : 'info'}
      title={r.details.enrollment_no ? 'Matching student record' : 'Possible student records'}
    >
      {matches.map((m) => (
        <span key={m.id} className="block">
          {m.full_name} · {m.enrollment_no} · {m.course_name}
          {m.name_matches ? ' · name matches' : ' · name does NOT match: check who this is'}
          {m.has_login ? ' · already has a login' : ''}
          {m.date_of_birth_matches === true
            ? ' · date of birth matches'
            : m.date_of_birth_matches === false
              ? ' · date of birth does NOT match'
              : ' · no date of birth on record'}
        </span>
      ))}
    </Alert>
  );
}

function ApproveModal({ request: r, onClose }: { request: SignupRequest; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const usable = (r.student_matches ?? []).filter((m) => !m.has_login && m.status === 'active');
  // '' = create a new student record from the application.
  const [studentId, setStudentId] = useState(usable[0]?.id ?? '');
  const [courseId, setCourseId] = useState('');
  const [enrollmentNo, setEnrollmentNo] = useState('');
  const options = useAcademicOptions(r.role === 'STUDENT');
  const [parentId, setParentId] = useState('');
  const [employeeNo, setEmployeeNo] = useState(r.details.employee_no ?? '');
  const [designation, setDesignation] = useState(r.details.designation ?? '');
  const approve = useMutation({
    mutationFn: () =>
      api.signups.approve(
        r.id,
        r.role === 'STUDENT'
          ? studentId
            ? { student_id: studentId }
            : { course_id: courseId, enrollment_no: enrollmentNo.trim() }
          : r.role === 'PARENT'
            ? parentId
              ? { parent_id: parentId }
              : {}
            : { employee_no: employeeNo.trim(), designation: designation.trim() || undefined },
      ),
    onSuccess: () => {
      toast.success(`${r.full_name} can now sign in.`);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'signups'] });
      onClose();
    },
  });
  const errors = fieldErrorsOf(approve.error);
  return (
    <FormModal
      open
      title={`Approve ${r.full_name}`}
      description="They get an email and can sign in at once."
      submitLabel="Approve"
      busy={approve.isPending}
      error={approve.isError && !Object.keys(errors).length ? problemText(approve.error) : null}
      onSubmit={() => approve.mutate()}
      onClose={onClose}
    >
      {r.role === 'STUDENT' ? (
        <>
          <SelectField
            label="Student record"
            value={studentId}
            onChange={(event) => setStudentId(event.target.value)}
            options={[
              ...usable.map((m) => ({
                value: m.id,
                label: `Use ${m.full_name} · ${m.enrollment_no} · ${m.course_name}`,
              })),
              { value: '', label: 'Create a new student record' },
            ]}
            error={errors.student_id}
          />
          {studentId ? null : (
            <>
              <SelectField
                label="Course"
                placeholder="Choose the course"
                value={courseId}
                onChange={(event) => setCourseId(event.target.value)}
                options={(options.data?.courses ?? []).map((c) => ({
                  value: c.id,
                  label: `${c.name} (${c.code})`,
                }))}
                error={errors.course_id}
              />
              <TextField
                label="Admission number"
                value={enrollmentNo}
                onChange={(event) => setEnrollmentNo(event.target.value)}
                error={errors.enrollment_no}
              />
              <p className="text-sm text-ink-muted">
                The record uses the name, email and mobile number from the application. Add the
                class (semester, division, roll number) afterwards on the Students page.
              </p>
            </>
          )}
        </>
      ) : null}
      {r.role === 'PARENT' ? (
        <SelectField
          label="Parent record"
          value={parentId}
          onChange={(event) => setParentId(event.target.value)}
          options={[
            { value: '', label: 'Create a new parent record' },
            ...(r.parent_matches ?? []).map((m) => ({
              value: m.id,
              label: `Use ${m.full_name} · ${m.phone}${m.email ? ` · ${m.email}` : ''} (${m.child_count} linked)`,
            })),
          ]}
          hint="Records imported without a sign-in that share this email or phone are listed."
          error={errors.parent_id ?? errors.phone}
        />
      ) : null}
      {r.role === 'TEACHER' ? (
        <>
          <TextField
            label="Employee number"
            value={employeeNo}
            onChange={(event) => setEmployeeNo(event.target.value)}
            error={errors.employee_no}
          />
          <TextField
            label="Designation"
            value={designation}
            onChange={(event) => setDesignation(event.target.value)}
            error={errors.designation}
          />
          <p className="text-sm text-ink-muted">
            Assign classes and subjects afterwards on the Teaching assignments page.
          </p>
        </>
      ) : null}
    </FormModal>
  );
}

function RejectModal({
  title,
  onSubmit,
  onClose,
}: {
  title: string;
  onSubmit(reason?: string): Promise<unknown>;
  onClose(): void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const reject = useMutation({
    mutationFn: () => onSubmit(reason.trim() || undefined),
    onSuccess: () => {
      toast.success('Rejected. The person was told by email.');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'signups'] });
      onClose();
    },
  });
  return (
    <FormModal
      open
      title={title}
      description="The reason, if you give one, is included in the email."
      submitLabel="Reject"
      busy={reject.isPending}
      error={reject.isError ? problemText(reject.error) : null}
      onSubmit={() => reject.mutate()}
      onClose={onClose}
    >
      <TextAreaField
        label="Reason (optional)"
        maxLength={500}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
    </FormModal>
  );
}

// --------------------------------------------------------------------- links

function LinkRequests() {
  const { api } = useAuth();
  const [status, setStatus] = useState<LinkRequestStatus>('pending');
  const [page, setPage] = useState(1);
  const [approving, setApproving] = useState<LinkRequest | null>(null);
  const [rejecting, setRejecting] = useState<LinkRequest | null>(null);
  const links = useQuery({
    queryKey: ['admin', 'signups', 'links', status, page],
    queryFn: ({ signal }) => api.signups.links({ status, page }, signal),
    placeholderData: keepPreviousData,
  });
  return (
    <Card>
      <FilterBar>
        <StatusFilter
          value={status}
          options={['pending', 'approved', 'rejected', 'withdrawn']}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        />
      </FilterBar>
      <PagedBody<LinkRequest>
        query={links}
        label="link requests"
        columns={4}
        isFiltered={false}
        onClear={() => setStatus('pending')}
        onPageChange={setPage}
        empty={
          <EmptyState
            icon={<UserPlus className="size-5" aria-hidden />}
            title={status === 'pending' ? 'No link requests waiting' : `No ${status} link requests`}
            description="A parent asks to be linked by entering the code shown in the student's settings."
          />
        }
      >
        {(items) => (
          <ul className="divide-y divide-line">
            {items.map((l) => {
              const accountReady =
                l.parent_id !== null && ['invited', 'active'].includes(l.parent_account_status);
              return (
                <li key={l.id} className="flex flex-col gap-4 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={l.parent_name} />
                      <h3 className="text-base font-semibold text-ink">
                        {l.parent_name} → {l.student_name}
                      </h3>
                    </div>
                    {l.status === 'pending' ? (
                      <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" onClick={() => setRejecting(l)}>
                          Reject
                        </Button>
                        <Button
                          onClick={() => setApproving(l)}
                          disabled={!accountReady || l.guardian_count >= l.max_guardians}
                        >
                          Approve
                        </Button>
                      </div>
                    ) : (
                      <Badge tone={l.status === 'approved' ? 'success' : 'neutral'}>
                        {l.status[0]!.toUpperCase() + l.status.slice(1)}
                      </Badge>
                    )}
                  </div>
                  <DescriptionList
                    columns={3}
                    items={[
                      {
                        label: 'Relationship',
                        value: RELATIONSHIP_LABEL[l.relationship] ?? l.relationship,
                      },
                      {
                        label: 'Asked with',
                        value:
                          l.method === 'code'
                            ? "The child's 6-digit code (the child shared it)"
                            : 'Admission number only (check with the family)',
                      },
                      { label: 'Parent email', value: l.parent_email },
                      ...(l.parent_phone ? [{ label: 'Parent phone', value: l.parent_phone }] : []),
                      {
                        label: 'Student',
                        value: `${l.student_name} · ${l.enrollment_no} · ${l.course_name}`,
                      },
                      {
                        label: 'Guardians linked',
                        value: `${l.guardian_count} of ${l.max_guardians}`,
                      },
                      { label: 'Requested', value: formatDateTime(l.created_at) },
                      ...(l.review_note ? [{ label: 'Reason', value: l.review_note }] : []),
                    ]}
                  />
                  {l.status === 'pending' && !accountReady ? (
                    <Alert tone="warning">
                      Approve the parent's account on the Accounts tab first.
                    </Alert>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </PagedBody>
      <DialogPresence>
        {approving ? (
          <ApproveLinkModal link={approving} onClose={() => setApproving(null)} />
        ) : null}
      </DialogPresence>
      <DialogPresence>
        {rejecting ? (
          <RejectModal
            title={`Reject ${rejecting.parent_name}'s link to ${rejecting.student_name}?`}
            onSubmit={(reason) => api.signups.rejectLink(rejecting.id, reason)}
            onClose={() => setRejecting(null)}
          />
        ) : null}
      </DialogPresence>
    </Card>
  );
}

function ApproveLinkModal({ link, onClose }: { link: LinkRequest; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [primary, setPrimary] = useState(false);
  const [notify, setNotify] = useState(true);
  const approve = useMutation({
    mutationFn: () =>
      api.signups.approveLink(link.id, { is_primary: primary, receives_notifications: notify }),
    onSuccess: () => {
      toast.success(`${link.parent_name} is now linked to ${link.student_name}.`);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'signups'] });
      onClose();
    },
  });
  return (
    <FormModal
      open
      title={`Link ${link.parent_name} to ${link.student_name}?`}
      description="The parent will see this student's attendance, results, fees and notices."
      submitLabel="Approve link"
      busy={approve.isPending}
      error={approve.isError ? problemText(approve.error) : null}
      onSubmit={() => approve.mutate()}
      onClose={onClose}
    >
      <CheckboxField
        label="Primary guardian"
        checked={primary}
        onChange={(event) => setPrimary(event.target.checked)}
      />
      <CheckboxField
        label="Receives notifications"
        checked={notify}
        onChange={(event) => setNotify(event.target.checked)}
      />
    </FormModal>
  );
}

// ----------------------------------------------------------- guardian removals

const REMOVAL_WORDS: Record<GuardianRemovalStatus, string> = {
  pending: 'Waiting',
  approved: 'Removed',
  rejected: 'Kept',
  cancelled: 'Withdrawn by the student',
};

/** Students asking the college to remove a linked guardian (S-70). */
function GuardianRemovals() {
  const { api } = useAuth();
  const [status, setStatus] = useState<GuardianRemovalStatus>('pending');
  const [page, setPage] = useState(1);
  const [deciding, setDeciding] = useState<{ row: GuardianRemovalRow; approve: boolean } | null>(
    null,
  );
  const rows = useQuery({
    queryKey: ['admin', 'signups', 'removals', status, page],
    queryFn: ({ signal }) => api.signups.removals({ status, page }, signal),
    placeholderData: keepPreviousData,
  });
  return (
    <Card>
      <FilterBar>
        <SelectField
          label="Show"
          className="max-w-52"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as GuardianRemovalStatus);
            setPage(1);
          }}
          options={(Object.keys(REMOVAL_WORDS) as GuardianRemovalStatus[]).map((o) => ({
            value: o,
            label: REMOVAL_WORDS[o],
          }))}
        />
      </FilterBar>
      <PagedBody<GuardianRemovalRow>
        query={rows}
        label="guardian removal requests"
        columns={4}
        isFiltered={false}
        onClear={() => setStatus('pending')}
        onPageChange={setPage}
        empty={
          <EmptyState
            icon={<UserPlus className="size-5" aria-hidden />}
            title={status === 'pending' ? 'No removal requests waiting' : 'Nothing here'}
            description="A student asks for a guardian to be removed from their Parent / Guardian Access settings."
          />
        }
      >
        {(items) => (
          <ul className="divide-y divide-line">
            {items.map((r) => (
              <li key={r.id} className="flex flex-col gap-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={r.student_name} />
                    <h3 className="text-base font-semibold text-ink">
                      {r.student_name} asks to remove {r.parent_name}
                    </h3>
                  </div>
                  {r.status === 'pending' ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        onClick={() => setDeciding({ row: r, approve: false })}
                      >
                        Keep the link
                      </Button>
                      <Button
                        variant="danger"
                        disabled={!r.still_linked}
                        onClick={() => setDeciding({ row: r, approve: true })}
                      >
                        Remove guardian
                      </Button>
                    </div>
                  ) : (
                    <Badge tone={r.status === 'approved' ? 'success' : 'neutral'}>
                      {REMOVAL_WORDS[r.status]}
                    </Badge>
                  )}
                </div>
                <DescriptionList
                  columns={3}
                  items={[
                    { label: 'Student', value: `${r.student_name} · ${r.enrollment_no}` },
                    {
                      label: 'Guardian',
                      value: r.relationship
                        ? `${r.parent_name} (${RELATIONSHIP_LABEL[r.relationship] ?? r.relationship})`
                        : `${r.parent_name} (no longer linked)`,
                    },
                    { label: "Student's reason", value: r.reason ?? '–' },
                    { label: 'Asked', value: formatDateTime(r.created_at) },
                    ...(r.decided_at
                      ? [
                          {
                            label: 'Decided',
                            value: `${formatDateTime(r.decided_at)}${r.decided_by_name ? ` by ${r.decided_by_name}` : ''}`,
                          },
                        ]
                      : []),
                    ...(r.decision_note ? [{ label: 'Note', value: r.decision_note }] : []),
                  ]}
                />
              </li>
            ))}
          </ul>
        )}
      </PagedBody>
      <DialogPresence>
        {deciding ? (
          <DecideRemovalModal
            row={deciding.row}
            approve={deciding.approve}
            onClose={() => setDeciding(null)}
          />
        ) : null}
      </DialogPresence>
    </Card>
  );
}

function DecideRemovalModal({
  row,
  approve,
  onClose,
}: {
  row: GuardianRemovalRow;
  approve: boolean;
  onClose(): void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const decide = useMutation({
    mutationFn: () =>
      approve
        ? api.signups.approveRemoval(row.id, note.trim() || undefined)
        : api.signups.rejectRemoval(row.id, note.trim() || undefined),
    onSuccess: () => {
      toast.success(
        approve ? 'Guardian removed' : 'Link kept',
        'The student was told in EduConnect.',
      );
      void queryClient.invalidateQueries({ queryKey: ['admin', 'signups'] });
      onClose();
    },
  });
  return (
    <FormModal
      open
      title={
        approve
          ? `Remove ${row.parent_name} as ${row.student_name}'s guardian?`
          : `Keep ${row.parent_name} linked to ${row.student_name}?`
      }
      description={
        approve
          ? "The guardian stops seeing the student's record at once. EduConnect does not tell the guardian; contact them if needed."
          : 'The student is told the link stays.'
      }
      submitLabel={approve ? 'Remove guardian' : 'Keep the link'}
      busy={decide.isPending}
      error={decide.isError ? problemText(decide.error) : null}
      onSubmit={() => decide.mutate()}
      onClose={onClose}
    >
      <TextAreaField
        label="Note for the student (optional)"
        maxLength={500}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
    </FormModal>
  );
}
