import {
  ApiClientError,
  type Enrollment,
  type Guardian,
  type Relationship,
  type StudentDetail,
  type StudentHistory,
  type StudentStatus,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  divisionLabel,
  errorMessage,
  formatDate,
  formatDateTime,
  formatMarks,
  StudentRecordPage,
  statusTone,
  studentQueryKey,
  titleCase,
} from '@educonnect/screens';
import {
  Avatar,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  ConfirmDialog,
  DescriptionList,
  DialogPresence,
  EmailText,
  EmptyState,
  SelectField,
  StatCard,
  StatGrid,
  StatusPage,
  Table,
  Td,
  TextAreaField,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  KeyRound,
  Pencil,
  Plus,
  ShieldAlert,
  Trash2,
  UserPlus,
  IdCard,
  School,
  CalendarCheck,
  NotebookPen,
  IndianRupee,
  Trophy,
  FileText,
  UsersRound,
  Wallet,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { FormModal } from '../components/FormModal';
import { AdminHeader, QueryBlock } from '../components/ListParts';
import { fieldErrorsOf, problemText, STUDENT_STATUSES } from '../lib/admin';
import { FEE_STATUS_LABEL, FEE_STATUS_TONE, rupees } from '../lib/fees';
import { useAcademicOptions } from '../lib/useAcademicOptions';
import { StudentDocumentsCard } from './comms/DocumentsPage';
import { MessageHistoryCard } from '../components/NotificationCards';
import { StudentFormModal } from './StudentsPage';

const RELATIONSHIPS: Relationship[] = [
  'father',
  'mother',
  'guardian',
  'grandparent',
  'sibling',
  'other',
];

/** Admins manage the record; teachers see the read-only record of their students. */
export function StudentDetailPage() {
  const { studentId = '' } = useParams();
  const { hasRole } = useAuth();
  if (!hasRole('SUPER_ADMIN', 'COLLEGE_ADMIN')) {
    return (
      <StudentRecordPage
        studentId={studentId}
        backTo={{ to: '/students', label: 'Students' }}
        actions={
          <Link
            to={`/attendance/reports?tab=student&student=${studentId}`}
            className="inline-block text-sm font-medium text-brand-700 hover:underline pointer-coarse:py-3"
          >
            Attendance history
          </Link>
        }
      />
    );
  }
  return <StudentAdminPage studentId={studentId} />;
}

type Dialog =
  | { kind: 'edit' }
  | { kind: 'status' }
  | { kind: 'portal' }
  | { kind: 'enrol' }
  | { kind: 'enrollment'; enrollment: Enrollment }
  | { kind: 'guardian'; guardian?: Guardian }
  | { kind: 'unlink'; guardian: Guardian }
  | null;

function StudentAdminPage({ studentId }: { studentId: string }) {
  const { api, can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);

  const student = useQuery({
    queryKey: studentQueryKey(studentId),
    queryFn: ({ signal }) => api.students.get(studentId, signal),
    retry: (count, error) => !(error instanceof ApiClientError && error.status < 500) && count < 1,
  });
  const history = useQuery({
    queryKey: ['admin', 'students', studentId, 'history'],
    queryFn: ({ signal }) => api.admin.students.history(studentId, signal),
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: studentQueryKey(studentId) }),
      queryClient.invalidateQueries({ queryKey: ['admin'] }),
      queryClient.invalidateQueries({ queryKey: ['students', 'list'] }),
    ]);
  };

  const portal = useMutation({
    mutationFn: () => api.admin.students.grantPortalAccess(studentId),
    onSuccess: async (r) => {
      close();
      if (r.invite_sent)
        toast.success('Portal sign-in created', 'An invitation was emailed to the student.');
      else toast.error('Sign-in created, but the invitation email failed');
      await refresh();
    },
    onError: (e) => {
      close();
      toast.error('Portal access not granted', problemText(e));
    },
  });

  const unlink = useMutation({
    mutationFn: (g: Guardian) => api.admin.students.unlinkGuardian(studentId, g.id),
    onSuccess: async (_r, g) => {
      close();
      toast.success('Guardian unlinked', g.full_name);
      await refresh();
    },
    onError: (e) => {
      close();
      toast.error('Guardian not unlinked', problemText(e));
    },
  });

  if (student.isError && student.error instanceof ApiClientError && student.error.status === 404) {
    return (
      <StatusPage
        code="404"
        title="Student not found"
        description="This student does not exist or belongs to another college."
        action={
          <Link to="/students" className={buttonStyles()}>
            Students
          </Link>
        }
      />
    );
  }

  const s = student.data;
  const canManage = can('students.manage');

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Students', to: '/students' }, { label: s?.full_name ?? 'Student' }]}
        person={s?.full_name}
        title={
          s ? (
            <span className="inline-flex flex-wrap items-center gap-3">
              {s.full_name}
              <Badge tone={statusTone(s.status)} dot>
                {titleCase(s.status)}
              </Badge>
            </span>
          ) : (
            'Student'
          )
        }
        description={s ? `Enrollment no. ${s.enrollment_no} · ${s.course.name}` : undefined}
        actions={
          s && canManage ? (
            <div className="flex flex-wrap gap-2">
              {!s.has_portal_access && s.email && can('users.manage') ? (
                <Button
                  variant="secondary"
                  leadingIcon={<KeyRound className="size-4" aria-hidden />}
                  onClick={() => setDialog({ kind: 'portal' })}
                >
                  Give portal access
                </Button>
              ) : null}
              <Button
                variant="secondary"
                leadingIcon={<ShieldAlert className="size-4" aria-hidden />}
                onClick={() => setDialog({ kind: 'status' })}
              >
                Change status
              </Button>
              <Button
                leadingIcon={<Pencil className="size-4" aria-hidden />}
                onClick={() => setDialog({ kind: 'edit' })}
              >
                Edit
              </Button>
            </div>
          ) : null
        }
      />

      <QueryBlock query={student} label="student record">
        {(data) => (
          <>
            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader icon={IdCard} title="Details" />
                <CardBody className="py-1">
                  <DescriptionList
                    items={[
                      { label: 'Course', value: `${data.course.name} (${data.course.code})` },
                      { label: 'Admission year', value: data.admission_year ?? '–' },
                      { label: 'Date of birth', value: formatDate(data.date_of_birth) },
                      { label: 'Gender', value: data.gender ? titleCase(data.gender) : '–' },
                      { label: 'Email', value: data.email ?? '–' },
                      { label: 'Phone', value: data.phone ?? '–' },
                      { label: 'Address', value: data.address ?? '–' },
                      {
                        label: 'Portal access',
                        value: data.has_portal_access
                          ? 'Has a sign-in'
                          : data.email
                            ? 'No sign-in yet'
                            : 'Needs an email address',
                      },
                    ]}
                  />
                </CardBody>
              </Card>
              <GuardiansCard
                student={data}
                canManage={canManage}
                onAdd={() => setDialog({ kind: 'guardian' })}
                onEdit={(g) => setDialog({ kind: 'guardian', guardian: g })}
                onUnlink={(g) => setDialog({ kind: 'unlink', guardian: g })}
              />
            </div>

            <StudentDocumentsCard studentId={data.id} className="mt-6" />
            {can('notifications.manage') ? (
              <MessageHistoryCard studentId={data.id} className="mt-6" />
            ) : null}

            <Card className="mt-6">
              <CardHeader
                icon={School}
                title="Enrollments"
                description="One active enrollment at a time; enrolling in a new semester completes the previous one."
                actions={
                  canManage && data.status === 'active' ? (
                    <Button
                      size="sm"
                      leadingIcon={<Plus className="size-4" aria-hidden />}
                      onClick={() => setDialog({ kind: 'enrol' })}
                    >
                      Enroll
                    </Button>
                  ) : null
                }
              />
              {data.enrollments.length === 0 ? (
                <EmptyState
                  title="Not enrolled yet"
                  description="Enroll the student in a semester and division."
                />
              ) : (
                <Table caption="Enrollments">
                  <thead>
                    <tr>
                      <Th>Academic year</Th>
                      <Th>Semester</Th>
                      <Th>Division</Th>
                      <Th>Roll no.</Th>
                      <Th>Enrolled on</Th>
                      <Th>Status</Th>
                      {canManage ? <Th className="text-right">Actions</Th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {data.enrollments.map((e) => (
                      <Tr key={e.id}>
                        <Td>{e.academic_year}</Td>
                        <Td>{e.semester_name}</Td>
                        <Td>{divisionLabel(e.division_name)}</Td>
                        <Td className="tabular-nums">{e.roll_no}</Td>
                        <Td>{formatDate(e.enrolled_on)}</Td>
                        <Td>
                          <Badge tone={statusTone(e.status)}>{titleCase(e.status)}</Badge>
                        </Td>
                        {canManage ? (
                          <Td className="text-right">
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Edit enrollment ${e.semester_name} ${e.academic_year}`}
                              onClick={() => setDialog({ kind: 'enrollment', enrollment: e })}
                            >
                              <Pencil className="size-4" aria-hidden />
                            </Button>
                          </Td>
                        ) : null}
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          </>
        )}
      </QueryBlock>

      <h2 className="mt-8 mb-4 text-xl font-semibold text-ink">Academic history</h2>
      <QueryBlock query={history} label="academic history">
        {(h) => (
          <div className="grid gap-6">
            <HistoryFigures history={h} enrollments={s?.enrollments ?? []} />
            <Card>
              <CardHeader
                icon={CalendarCheck}
                tone="success"
                title="Attendance by semester"
                description="Counted lectures only: cancelled lectures are left out, and approved leave follows the college's attendance policy."
                actions={
                  <Link
                    to={`/attendance/reports?tab=student&student=${studentId}`}
                    className="text-sm font-medium text-brand-700 hover:underline"
                  >
                    Full attendance history
                  </Link>
                }
              />
              {h.semesters.length === 0 ? (
                <EmptyState title="No semesters yet" />
              ) : (
                <Table caption="Attendance by semester">
                  <thead>
                    <tr>
                      <Th>Semester</Th>
                      <Th>Division</Th>
                      <Th className="text-right">Sessions</Th>
                      <Th className="text-right">Attended</Th>
                      <Th className="text-right">Leave</Th>
                      <Th className="text-right">Attendance</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {h.semesters.map((row) => (
                      <Tr key={row.enrollment_id}>
                        <Td>
                          Semester {row.semester_number} · {row.academic_year}
                        </Td>
                        <Td>{divisionLabel(row.division_name)}</Td>
                        <Td className="text-right tabular-nums">{row.sessions}</Td>
                        <Td className="text-right tabular-nums">{row.attended}</Td>
                        <Td className="text-right tabular-nums">{row.approved_leave}</Td>
                        <Td className="text-right tabular-nums">
                          {row.attendance_percentage === null
                            ? '–'
                            : `${row.attendance_percentage}%`}
                          {row.is_short ? (
                            <Badge tone="danger" className="ml-2">
                              Short
                            </Badge>
                          ) : null}
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
            <div className="grid gap-6 xl:grid-cols-2">
              <Card>
                <CardHeader
                  icon={NotebookPen}
                  title="Marks"
                  description="Internal + external marks; results not yet published are marked."
                />
                {h.marks.length === 0 ? (
                  <EmptyState title="No marks recorded" />
                ) : (
                  <Table caption="Marks">
                    <thead>
                      <tr>
                        <Th>Examination</Th>
                        <Th>Subject</Th>
                        <Th className="text-right">Marks</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {h.marks.map((m) => (
                        <Tr key={`${m.examination_id}-${m.subject_code}`}>
                          <Td>
                            {m.examination_name}
                            {m.published_at ? null : (
                              <span className="ml-2 text-xs text-ink-muted">(not published)</span>
                            )}
                          </Td>
                          <Td>
                            {m.subject_code} {m.subject_name}
                          </Td>
                          <Td className="text-right tabular-nums">
                            {m.marks_obtained === null
                              ? m.is_absent
                                ? 'Absent'
                                : '–'
                              : `${formatMarks(m.marks_obtained)} / ${formatMarks(m.max_marks)}`}
                            <span className="block text-xs text-ink-muted">
                              {[
                                m.internal_absent
                                  ? 'Int AB'
                                  : m.internal_marks !== null
                                    ? `Int ${formatMarks(m.internal_marks)}`
                                    : null,
                                m.external_absent
                                  ? 'Ext AB'
                                  : m.external_marks !== null
                                    ? `Ext ${formatMarks(m.external_marks)}`
                                    : null,
                              ]
                                .filter(Boolean)
                                .join(' + ')}
                            </span>
                          </Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </Card>
              <Card>
                <CardHeader
                  icon={IndianRupee}
                  tone="accent"
                  title="Fees"
                  actions={
                    can('fees.manage') ? (
                      <Link
                        to={`/fees?student_id=${studentId}`}
                        className="text-sm font-medium text-brand-700 hover:underline"
                      >
                        Open in fees
                      </Link>
                    ) : null
                  }
                />
                {h.fees.length === 0 ? (
                  <EmptyState title="No fees assigned" />
                ) : (
                  <Table caption="Fees">
                    <thead>
                      <tr>
                        <Th>Fee</Th>
                        <Th>Due</Th>
                        <Th className="text-right">Paid</Th>
                        <Th className="text-right">Balance</Th>
                        <Th>Status</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {h.fees.map((f) => {
                        const display = f.is_overdue ? 'overdue' : f.status;
                        return (
                          <Tr key={f.id}>
                            <Td>
                              {can('fees.manage') ? (
                                <Link
                                  to={`/fees/${f.id}`}
                                  className="text-brand-700 hover:underline"
                                >
                                  {f.name}
                                </Link>
                              ) : (
                                f.name
                              )}
                              <span className="block text-xs text-ink-muted">
                                {f.academic_year}
                              </span>
                            </Td>
                            <Td>{f.due_date ? formatDate(f.due_date) : '–'}</Td>
                            <Td className="text-right tabular-nums">
                              {rupees(f.amount_paid)}
                              {f.pending_clearance ? (
                                <span className="block text-xs text-ink-muted">
                                  +{rupees(f.pending_clearance)} uncleared
                                </span>
                              ) : null}
                            </Td>
                            <Td className="text-right tabular-nums">{rupees(f.balance)}</Td>
                            <Td>
                              <Badge tone={FEE_STATUS_TONE[display]}>
                                {FEE_STATUS_LABEL[display]}
                              </Badge>
                            </Td>
                          </Tr>
                        );
                      })}
                    </tbody>
                  </Table>
                )}
              </Card>
              <Card>
                <CardHeader icon={Trophy} title="Report cards" />
                {h.reports.length === 0 ? (
                  <EmptyState title="No report cards yet" />
                ) : (
                  <ul className="divide-y divide-line">
                    {h.reports.map((r) => (
                      <li key={r.id} className="px-5 py-3 text-sm">
                        <span className="font-medium text-ink">
                          {titleCase(r.report_type)} · Semester {r.semester_number}
                        </span>
                        <span className="text-ink-muted">
                          {' '}
                          · {r.percentage === null ? '–' : `${r.percentage}%`}{' '}
                          {r.grade ? `· ${r.grade}` : ''}{' '}
                          {r.result ? `· ${titleCase(r.result)}` : ''} ·{' '}
                          {r.published_at
                            ? `published ${formatDate(r.published_at)}`
                            : 'not published'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <Card>
                <CardHeader icon={FileText} tone="info" title="Forms" />
                {h.forms.length === 0 ? (
                  <EmptyState title="No forms assigned" />
                ) : (
                  <ul className="divide-y divide-line">
                    {h.forms.map((f) => (
                      <li
                        key={f.id}
                        className="flex items-center justify-between gap-3 px-5 py-3 text-sm"
                      >
                        <span className="min-w-0">
                          <span className="font-medium text-ink">{f.title}</span>
                          <span className="block text-xs text-ink-muted">
                            {f.submitted_at
                              ? `Submitted ${formatDateTime(f.submitted_at)}`
                              : `Due ${formatDateTime(f.due_at, '–')}`}
                          </span>
                        </span>
                        <Badge
                          tone={
                            f.status === 'submitted' || f.status === 'approved'
                              ? 'success'
                              : 'warning'
                          }
                        >
                          {titleCase(f.status)}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        )}
      </QueryBlock>

      <DialogPresence>
        {dialog?.kind === 'edit' && s ? (
          <StudentFormModal
            student={s}
            onClose={close}
            onSaved={async () => {
              close();
              toast.success('Student updated');
              await refresh();
            }}
          />
        ) : null}
      </DialogPresence>
      <DialogPresence>
        {dialog?.kind === 'status' && s ? (
          <StatusModal
            student={s}
            onClose={close}
            onSaved={async (status) => {
              close();
              toast.success('Status changed', `${s.full_name} is now ${status}.`);
              await refresh();
            }}
          />
        ) : null}
      </DialogPresence>
      <DialogPresence>
        {(dialog?.kind === 'enrol' || dialog?.kind === 'enrollment') && s ? (
          <EnrollmentModal
            student={s}
            enrollment={dialog.kind === 'enrollment' ? dialog.enrollment : undefined}
            onClose={close}
            onSaved={async () => {
              close();
              toast.success(dialog.kind === 'enrol' ? 'Student enrolled' : 'Enrollment updated');
              await refresh();
            }}
          />
        ) : null}
      </DialogPresence>
      <DialogPresence>
        {dialog?.kind === 'guardian' && s ? (
          <GuardianModal
            student={s}
            guardian={dialog.guardian}
            onClose={close}
            onSaved={async (message) => {
              close();
              toast.success(message);
              await refresh();
            }}
          />
        ) : null}
      </DialogPresence>
      <ConfirmDialog
        open={dialog?.kind === 'portal'}
        title="Give portal access?"
        confirmLabel="Create sign-in and send invitation"
        tone="primary"
        busy={portal.isPending}
        onConfirm={() => portal.mutate()}
        onCancel={close}
      >
        A student sign-in is created for {s?.email} and an email invites them to set a password.
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog?.kind === 'unlink'}
        title="Unlink this guardian?"
        confirmLabel={dialog?.kind === 'unlink' ? `Unlink ${dialog.guardian.full_name}` : 'Unlink'}
        busy={unlink.isPending}
        onConfirm={() => dialog?.kind === 'unlink' && unlink.mutate(dialog.guardian)}
        onCancel={close}
      >
        They will no longer see this student in the parent portal or receive notifications about
        them. The parent record itself is kept.
      </ConfirmDialog>
    </>
  );
}

/** Totals of the tables below, so the record can be read at a glance. */
function HistoryFigures({
  history: h,
  enrollments,
}: {
  history: StudentHistory;
  enrollments: Enrollment[];
}) {
  const current = enrollments.find((e) => e.status === 'active');
  const semester = h.semesters.find((row) => row.enrollment_id === current?.id) ?? h.semesters[0];
  const due = h.fees.reduce((sum, f) => sum + f.balance, 0);
  const overdue = h.fees.some((f) => f.is_overdue);
  const open = h.forms.filter((f) => f.status !== 'submitted' && f.status !== 'approved').length;
  const published = new Set(h.marks.filter((m) => m.published_at).map((m) => m.examination_id));
  return (
    <StatGrid>
      <StatCard
        label="Attendance"
        value={
          !semester || semester.attendance_percentage === null
            ? '–'
            : `${semester.attendance_percentage}%`
        }
        hint={semester ? `Semester ${semester.semester_number}` : 'No semester yet'}
        icon={CalendarCheck}
        tone={semester?.is_short ? 'danger' : 'success'}
      />
      <StatCard
        label="Fees to pay"
        value={rupees(due)}
        hint={overdue ? 'Includes overdue fees' : `${h.fees.length} assigned`}
        icon={Wallet}
        tone={overdue ? 'danger' : 'accent'}
      />
      <StatCard
        label="Published results"
        value={published.size}
        hint="Examinations with marks"
        icon={Trophy}
        tone="brand"
      />
      <StatCard
        label="Forms to complete"
        value={open}
        hint={`${h.forms.length} assigned`}
        icon={FileText}
        tone={open ? 'warning' : 'info'}
      />
    </StatGrid>
  );
}

function GuardiansCard({
  student,
  canManage,
  onAdd,
  onEdit,
  onUnlink,
}: {
  student: StudentDetail;
  canManage: boolean;
  onAdd(): void;
  onEdit(g: Guardian): void;
  onUnlink(g: Guardian): void;
}) {
  const guardians = student.guardians ?? [];
  return (
    <Card>
      <CardHeader
        icon={UsersRound}
        tone="accent"
        title="Parents and guardians"
        description="Who sees this student in the parent portal and receives notifications."
        actions={
          canManage ? (
            <Button
              size="sm"
              leadingIcon={<UserPlus className="size-4" aria-hidden />}
              onClick={onAdd}
            >
              Link guardian
            </Button>
          ) : null
        }
      />
      {guardians.length === 0 ? (
        <EmptyState
          title="No guardians linked"
          description="Link an existing parent or add a new one."
        />
      ) : (
        <ul className="divide-y divide-line">
          {guardians.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3">
              <Avatar name={g.full_name} />
              <div className="min-w-0 flex-1 basis-40">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                  <Link
                    to={`/parents/${g.id}`}
                    className="wrap-anywhere hover:underline pointer-coarse:-my-2 pointer-coarse:py-2"
                  >
                    {g.full_name}
                  </Link>
                  <span className="font-normal text-ink-muted">{titleCase(g.relationship)}</span>
                  {g.is_primary ? <Badge tone="info">Primary</Badge> : null}
                </p>
                <p className="text-xs text-ink-muted">
                  <EmailText
                    text={`${g.phone}${g.email ? ` · ${g.email}` : ''}${
                      g.receives_notifications ? '' : ' · Notifications off'
                    }`}
                  />
                </p>
              </div>
              {canManage ? (
                <div className="ml-auto flex shrink-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Edit link to ${g.full_name}`}
                    onClick={() => onEdit(g)}
                  >
                    <Pencil className="size-4" aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Unlink ${g.full_name}`}
                    onClick={() => onUnlink(g)}
                  >
                    <Trash2 className="size-4 text-danger" aria-hidden />
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function StatusModal({
  student,
  onClose,
  onSaved,
}: {
  student: StudentDetail;
  onClose(): void;
  onSaved(status: string): Promise<void>;
}) {
  const { api } = useAuth();
  const [status, setStatus] = useState<StudentStatus>(student.status as StudentStatus);
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => api.admin.students.setStatus(student.id, status, reason.trim() || undefined),
    onSuccess: () => onSaved(status),
  });
  const leaving = status !== 'active';
  return (
    <FormModal
      open
      title="Change student status"
      description={student.full_name}
      submitLabel={
        leaving && student.status === 'active'
          ? `Set ${student.full_name} to ${status}`
          : 'Change status'
      }
      busy={save.isPending}
      error={save.isError ? errorMessage(save.error) : null}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <SelectField
        label="Status"
        options={STUDENT_STATUSES.map((s) => ({ value: s, label: titleCase(s) }))}
        value={status}
        onChange={(e) => setStatus(e.target.value as StudentStatus)}
      />
      {leaving ? (
        <p className="rounded-control bg-warning-soft px-3 py-2 text-sm text-warning">
          A student who is not active cannot sign in to the portal; any open session ends now. Their
          records are kept.
        </p>
      ) : null}
      <TextAreaField
        label="Reason"
        hint="Optional. Kept in the audit log."
        rows={2}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormModal>
  );
}

function EnrollmentModal({
  student,
  enrollment,
  onClose,
  onSaved,
}: {
  student: StudentDetail;
  enrollment?: Enrollment;
  onClose(): void;
  onSaved(): Promise<void>;
}) {
  const { api } = useAuth();
  const options = useAcademicOptions();
  const currentDivision = options.data?.divisions.find((d) => d.id === enrollment?.division_id);
  const [semesterId, setSemesterId] = useState('');
  const [divisionId, setDivisionId] = useState(enrollment?.division_id ?? '');
  const [rollNo, setRollNo] = useState(enrollment ? String(enrollment.roll_no) : '');
  const [status, setStatus] = useState(enrollment?.status ?? 'active');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const semester = enrollment ? (currentDivision?.semester_id ?? '') : semesterId;
  const semesters = (options.data?.semesters ?? []).filter(
    (s) => s.course_id === student.course.id,
  );
  const divisions = (options.data?.divisions ?? []).filter((d) => d.semester_id === semester);

  const save = useMutation({
    mutationFn: () =>
      enrollment
        ? api.admin.students.updateEnrollment(student.id, enrollment.id, {
            roll_no: rollNo,
            division_id: divisionId,
            status,
          })
        : api.admin.students.addEnrollment(student.id, {
            semester_id: semesterId,
            division_id: divisionId,
            roll_no: rollNo,
          }),
    onSuccess: () => onSaved(),
    onError: (e) => setErrors(fieldErrorsOf(e)),
  });
  const known = ['semester_id', 'division_id', 'roll_no', 'status'];
  const general =
    save.isError && !Object.keys(fieldErrorsOf(save.error)).some((k) => known.includes(k))
      ? problemText(save.error)
      : null;

  return (
    <FormModal
      open
      title={enrollment ? 'Edit enrollment' : 'Enroll student'}
      description={
        enrollment
          ? `${enrollment.semester_name} · ${enrollment.academic_year}`
          : `${student.full_name} · ${student.course.code}`
      }
      submitLabel={enrollment ? 'Save enrollment' : 'Enroll student'}
      busy={save.isPending}
      error={general}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      {enrollment ? null : (
        <SelectField
          label="Semester"
          required
          placeholder="Choose a semester"
          options={semesters.map((s) => ({
            value: s.id,
            label: `Semester ${s.number} · ${s.academic_year}`,
          }))}
          value={semesterId}
          error={errors.semester_id}
          onChange={(e) => {
            setSemesterId(e.target.value);
            setDivisionId('');
          }}
        />
      )}
      <SelectField
        label="Division"
        required
        placeholder="Choose a division"
        disabled={!semester}
        options={divisions.map((d) => ({ value: d.id, label: d.code }))}
        value={divisionId}
        error={errors.division_id}
        onChange={(e) => setDivisionId(e.target.value)}
      />
      <TextField
        label="Roll no."
        required
        inputMode="numeric"
        value={rollNo}
        error={errors.roll_no}
        onChange={(e) => setRollNo(e.target.value)}
      />
      {enrollment ? (
        <SelectField
          label="Status"
          options={['active', 'completed', 'detained', 'withdrawn'].map((v) => ({
            value: v,
            label: titleCase(v),
          }))}
          value={status}
          error={errors.status}
          onChange={(e) => setStatus(e.target.value)}
        />
      ) : null}
    </FormModal>
  );
}

function GuardianModal({
  student,
  guardian,
  onClose,
  onSaved,
}: {
  student: StudentDetail;
  guardian?: Guardian;
  onClose(): void;
  onSaved(message: string): Promise<void>;
}) {
  const { api } = useAuth();
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [search, setSearch] = useState('');
  const [parentId, setParentId] = useState('');
  const [relationship, setRelationship] = useState<Relationship>(
    (guardian?.relationship as Relationship) ?? 'father',
  );
  const [isPrimary, setIsPrimary] = useState(
    guardian?.is_primary ?? (student.guardians ?? []).length === 0,
  );
  const [notify, setNotify] = useState(guardian?.receives_notifications ?? true);
  const [person, setPerson] = useState({ full_name: '', phone: '', email: '' });
  const [createLogin, setCreateLogin] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);

  const parents = useQuery({
    queryKey: ['admin', 'parents', 'pick', search],
    queryFn: ({ signal }) =>
      api.admin.parents.list({ q: search || undefined, page_size: 10 }, signal),
    enabled: !guardian && mode === 'existing',
  });

  const save = useMutation({
    mutationFn: async () => {
      if (guardian) {
        await api.admin.students.updateGuardian(student.id, guardian.id, {
          relationship,
          is_primary: isPrimary,
          receives_notifications: notify,
        });
        return 'Guardian updated';
      }
      if (mode === 'existing') {
        await api.admin.students.linkGuardian(student.id, {
          parent_id: parentId,
          relationship,
          is_primary: isPrimary,
          receives_notifications: notify,
        });
        return 'Guardian linked';
      }
      await api.admin.parents.create({
        full_name: person.full_name,
        phone: person.phone,
        email: person.email || null,
        create_login: createLogin,
        confirm_duplicate: confirmDuplicate,
        link: { student_id: student.id, relationship, is_primary: isPrimary },
      });
      return 'Parent added and linked';
    },
    onSuccess: (message) => onSaved(message),
    onError: (e) => {
      if (e instanceof ApiClientError && e.code === 'possible_duplicate') setConfirmDuplicate(true);
      setErrors(fieldErrorsOf(e));
    },
  });

  const known = ['parent_id', 'relationship', 'full_name', 'phone', 'email'];
  const general =
    save.isError && !Object.keys(fieldErrorsOf(save.error)).some((k) => known.includes(k))
      ? problemText(save.error)
      : null;

  return (
    <FormModal
      open
      title={guardian ? `Edit ${guardian.full_name}` : 'Link a guardian'}
      description={student.full_name}
      submitLabel={
        guardian
          ? 'Save'
          : mode === 'existing'
            ? 'Link guardian'
            : confirmDuplicate
              ? 'Add parent anyway'
              : 'Add parent and link'
      }
      busy={save.isPending}
      error={general}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      {guardian ? null : (
        <div role="radiogroup" aria-label="Guardian" className="flex flex-wrap gap-2">
          {(['existing', 'new'] as const).map((value) => (
            <Button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              variant={mode === value ? 'tonal' : 'secondary'}
              size="sm"
              onClick={() => setMode(value)}
            >
              {value === 'existing' ? 'Existing parent' : 'New parent'}
            </Button>
          ))}
        </div>
      )}
      {!guardian && mode === 'existing' ? (
        <>
          <TextField
            label="Find a parent"
            type="search"
            placeholder="Name, phone or email"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <SelectField
            label="Parent"
            required
            placeholder={parents.isPending ? 'Loading…' : 'Choose a parent'}
            options={(parents.data?.items ?? []).map((p) => ({
              value: p.id,
              label: `${p.full_name} · ${p.phone}`,
            }))}
            value={parentId}
            error={errors.parent_id}
            onChange={(e) => setParentId(e.target.value)}
          />
        </>
      ) : null}
      {!guardian && mode === 'new' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Full name"
            required
            value={person.full_name}
            error={errors.full_name}
            onChange={(e) => setPerson({ ...person, full_name: e.target.value })}
          />
          <TextField
            label="Phone"
            type="tel"
            required
            value={person.phone}
            error={errors.phone}
            onChange={(e) => setPerson({ ...person, phone: e.target.value })}
          />
          <TextField
            label="Email"
            type="email"
            value={person.email}
            error={errors.email}
            onChange={(e) => setPerson({ ...person, email: e.target.value })}
          />
          <CheckboxField
            label="Create a portal sign-in"
            hint="Requires an email address."
            checked={createLogin}
            onChange={(e) => setCreateLogin(e.target.checked)}
          />
        </div>
      ) : null}
      {confirmDuplicate && mode === 'new' ? (
        <p className="rounded-control bg-warning-soft px-3 py-2 text-sm text-warning">
          A parent with the same name and phone already exists. Choose “Existing parent” to link
          them, or save again to add a separate record.
        </p>
      ) : null}
      <SelectField
        label="Relationship"
        options={RELATIONSHIPS.map((r) => ({ value: r, label: titleCase(r) }))}
        value={relationship}
        error={errors.relationship}
        onChange={(e) => setRelationship(e.target.value as Relationship)}
      />
      <CheckboxField
        label="Primary guardian"
        hint="The main contact. Only one guardian is primary."
        checked={isPrimary}
        onChange={(e) => setIsPrimary(e.target.checked)}
      />
      {mode === 'existing' || guardian ? (
        <CheckboxField
          label="Receives notifications"
          checked={notify}
          onChange={(e) => setNotify(e.target.checked)}
        />
      ) : null}
    </FormModal>
  );
}
