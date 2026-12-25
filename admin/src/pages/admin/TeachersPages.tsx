import {
  ApiClientError,
  type Assignment,
  type Permission,
  type TeacherDetail,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  divisionLabel,
  formatDate,
  formatDateTime,
  statusTone,
  titleCase,
} from '@educonnect/screens';
import {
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
  EmptyState,
  SelectField,
  SortableTh,
  StatusPage,
  Table,
  Td,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GraduationCap,
  Mail,
  Pencil,
  Plus,
  UserCheck,
  UserX,
  IdCard,
  NotebookPen,
  KeyRound,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { AssignmentFormModal } from '../../components/AssignmentFormModal';
import { FormModal } from '../../components/FormModal';
import {
  AdminHeader,
  ListToolbar,
  PagedBody,
  QueryBlock,
  PersonCell,
} from '../../components/ListParts';
import {
  blankToNull,
  fieldErrorsOf,
  permissionLabel,
  problemText,
  useListState,
} from '../../lib/admin';
import { useAcademicOptions } from '../../lib/useAcademicOptions';

// ----------------------------------------------------------------- list

export function TeachersPage() {
  const { api, can } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListState('name', ['department_id', 'status']);
  const options = useAcademicOptions();
  const [creating, setCreating] = useState(false);

  const teachers = useQuery({
    queryKey: ['admin', 'teachers', list.query],
    queryFn: ({ signal }) => api.admin.teachers.list(list.query, signal),
    placeholderData: keepPreviousData,
  });

  const canCreate = can('teachers.manage') && can('users.manage');

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'People' }, { label: 'Teachers' }]}
        title="Teachers"
        description="Teaching staff accounts. New teachers receive an email to set their password."
        actions={
          canCreate ? (
            <Button
              leadingIcon={<Plus className="size-4" aria-hidden />}
              onClick={() => setCreating(true)}
            >
              Add teacher
            </Button>
          ) : null
        }
      />
      <Card>
        <ListToolbar
          label="Search teachers"
          placeholder="Name, email or employee no."
          value={list.q}
          onSearch={list.setQuery}
        >
          <SelectField
            label="Department"
            className="min-w-44"
            placeholder="All"
            options={(options.data?.departments ?? []).map((d) => ({ value: d.id, label: d.name }))}
            value={list.filters.department_id}
            onChange={(e) => list.setFilter('department_id', e.target.value)}
          />
          <SelectField
            label="Account"
            className="min-w-36"
            placeholder="All"
            options={[
              { value: 'active', label: 'Active' },
              { value: 'invited', label: 'Invited' },
              { value: 'disabled', label: 'Deactivated' },
            ]}
            value={list.filters.status}
            onChange={(e) => list.setFilter('status', e.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={teachers}
          label="teachers"
          columns={6}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<GraduationCap className="size-5" aria-hidden />}
              title="No teachers yet"
              description="Add teachers, then assign them to subjects and divisions."
              action={
                canCreate ? <Button onClick={() => setCreating(true)}>Add teacher</Button> : null
              }
            />
          }
        >
          {(items) => (
            <Table caption="Teachers">
              <thead>
                <tr>
                  <SortableTh column="name" sort={list.sort} onSort={list.setSort}>
                    Name
                  </SortableTh>
                  <SortableTh column="employee_no" sort={list.sort} onSort={list.setSort}>
                    Employee no.
                  </SortableTh>
                  <SortableTh column="department" sort={list.sort} onSort={list.setSort}>
                    Department
                  </SortableTh>
                  <Th className="text-right">Classes</Th>
                  <SortableTh column="joined_on" sort={list.sort} onSort={list.setSort}>
                    Joined
                  </SortableTh>
                  <SortableTh column="status" sort={list.sort} onSort={list.setSort}>
                    Account
                  </SortableTh>
                </tr>
              </thead>
              <tbody>
                {items.map((t) => (
                  <Tr key={t.id}>
                    <Td>
                      <PersonCell name={t.full_name} to={`/teachers/${t.id}`} detail={t.email} />
                    </Td>
                    <Td className="tabular-nums">{t.employee_no}</Td>
                    <Td>{t.department_name ?? '–'}</Td>
                    <Td className="text-right tabular-nums">{t.assignment_count}</Td>
                    <Td>{formatDate(t.joined_on)}</Td>
                    <Td>
                      <AccountBadge status={t.account_status} />
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>

      <DialogPresence>
        {creating ? (
          <TeacherFormModal
            onClose={() => setCreating(false)}
            onSaved={async (teacher) => {
              setCreating(false);
              if (teacher.invite_sent === false) {
                toast.error(
                  'Teacher created, but the invitation email failed',
                  'Use “Resend invitation” on their page.',
                );
              } else {
                toast.success('Teacher created', `An invitation was emailed to ${teacher.email}.`);
              }
              await queryClient.invalidateQueries({ queryKey: ['admin'] });
              void navigate(`/teachers/${teacher.id}`);
            }}
          />
        ) : null}
      </DialogPresence>
    </>
  );
}

export function AccountBadge({ status }: { status: string | null }) {
  if (!status) return <Badge tone="neutral">No sign-in</Badge>;
  const label = status === 'disabled' ? 'Deactivated' : titleCase(status);
  return <Badge tone={status === 'invited' ? 'warning' : statusTone(status)}>{label}</Badge>;
}

// ----------------------------------------------------------------- form

function TeacherFormModal({
  teacher,
  onClose,
  onSaved,
}: {
  teacher?: TeacherDetail;
  onClose(): void;
  onSaved(teacher: TeacherDetail): Promise<void>;
}) {
  const { api } = useAuth();
  const options = useAcademicOptions();
  const [values, setValues] = useState({
    full_name: teacher?.full_name ?? '',
    email: teacher?.email ?? '',
    phone: teacher?.phone ?? '',
    employee_no: teacher?.employee_no ?? '',
    department_id: teacher?.department_id ?? '',
    designation: teacher?.designation ?? '',
    qualification: teacher?.qualification ?? '',
    joined_on: teacher?.joined_on ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const save = useMutation({
    mutationFn: () => {
      const body = blankToNull({ ...values });
      if (teacher) {
        // The email goes only when it changed: it is their login (A-196).
        const { email, ...changes } = body;
        return api.admin.teachers.update(
          teacher.id,
          email && email !== teacher.email ? { ...changes, email } : changes,
        );
      }
      return api.admin.teachers.create(body as typeof values);
    },
    onSuccess: onSaved,
    onError: (error) => setErrors(fieldErrorsOf(error)),
  });

  function field(name: keyof typeof values) {
    return {
      value: values[name],
      error: errors[name],
      onChange: (e: { target: { value: string } }) => {
        setValues((v) => ({ ...v, [name]: e.target.value }));
        setErrors(({ [name]: _cleared, ...rest }) => rest);
      },
    };
  }

  const general =
    save.isError && !Object.keys(fieldErrorsOf(save.error)).some((k) => k in values)
      ? problemText(save.error)
      : null;

  return (
    <FormModal
      open
      size="lg"
      title={teacher ? 'Edit teacher' : 'Add teacher'}
      description={
        teacher
          ? teacher.full_name
          : 'A sign-in is created and an email invites them to set a password.'
      }
      submitLabel={teacher ? 'Save changes' : 'Create teacher and send invitation'}
      busy={save.isPending}
      error={general}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Full name" required autoComplete="off" {...field('full_name')} />
        <TextField
          label="Email"
          type="email"
          required
          hint={
            teacher
              ? 'Changing it changes the email they log in with; they verify the new address in Settings.'
              : 'They sign in with this address.'
          }
          {...field('email')}
        />
        <TextField label="Employee no." required {...field('employee_no')} />
        <TextField
          label="Phone"
          type="tel"
          hint="10-digit mobile or +country code."
          {...field('phone')}
        />
        <SelectField
          label="Department"
          placeholder="No department"
          options={(options.data?.departments ?? []).map((d) => ({ value: d.id, label: d.name }))}
          {...field('department_id')}
        />
        <TextField label="Designation" placeholder="Lecturer" {...field('designation')} />
        <TextField label="Qualification" placeholder="M.E. Computer" {...field('qualification')} />
        <TextField label="Joined on" type="date" {...field('joined_on')} />
      </div>
    </FormModal>
  );
}

// ----------------------------------------------------------------- detail

type Pending = { kind: 'deactivate' | 'activate' } | { kind: 'end'; assignment: Assignment } | null;

export function TeacherDetailPage() {
  const { teacherId = '' } = useParams();
  const { api, can, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [pending, setPending] = useState<Pending>(null);

  const key = ['admin', 'teachers', 'detail', teacherId];
  const teacher = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.admin.teachers.get(teacherId, signal),
    retry: (count, error) => !(error instanceof ApiClientError && error.status < 500) && count < 1,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin'] });

  const invite = useMutation({
    mutationFn: () => api.admin.teachers.resendInvite(teacherId),
    onSuccess: (r) =>
      r.invite_sent
        ? toast.success('Invitation sent', `Sent to ${teacher.data?.email}.`)
        : toast.error('The invitation email could not be sent', 'Try again in a few minutes.'),
    onError: (e) => toast.error('Invitation not sent', problemText(e)),
  });

  const act = useMutation({
    mutationFn: async (action: NonNullable<Pending>) => {
      const t = teacher.data!;
      if (action.kind === 'end') return api.admin.assignments.end(action.assignment.id);
      if (action.kind === 'deactivate') return api.users.deactivate(t.profile_id);
      return api.users.activate(t.profile_id);
    },
    onSuccess: async (_r, action) => {
      setPending(null);
      toast.success(
        action.kind === 'end'
          ? 'Assignment ended'
          : action.kind === 'deactivate'
            ? 'Teacher deactivated'
            : 'Teacher reactivated',
      );
      await refresh();
    },
    onError: (e) => {
      setPending(null);
      toast.error('That did not work', problemText(e));
    },
  });

  if (teacher.isError && teacher.error instanceof ApiClientError && teacher.error.status === 404) {
    return (
      <StatusPage
        code="404"
        title="Teacher not found"
        description="This teacher does not exist or belongs to another college."
        action={
          <Link to="/teachers" className={buttonStyles()}>
            Teachers
          </Link>
        }
      />
    );
  }

  const canManage = can('teachers.manage');
  const canAssign = can('academics.manage');
  const t = teacher.data;

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Teachers', to: '/teachers' }, { label: t?.full_name ?? 'Teacher' }]}
        person={t?.full_name}
        title={t?.full_name ?? 'Teacher'}
        description={
          t
            ? `${t.employee_no} · ${t.designation ?? 'Teacher'}${t.department_name ? ` · ${t.department_name}` : ''}`
            : undefined
        }
        actions={
          t && canManage ? (
            <div className="flex flex-wrap gap-2">
              {t.account_status === 'invited' && can('users.manage') ? (
                <Button
                  variant="secondary"
                  loading={invite.isPending}
                  leadingIcon={<Mail className="size-4" aria-hidden />}
                  onClick={() => invite.mutate()}
                >
                  Resend invitation
                </Button>
              ) : null}
              {can('users.manage') && t.profile_id !== user?.id ? (
                t.account_status === 'disabled' ? (
                  <Button
                    variant="secondary"
                    leadingIcon={<UserCheck className="size-4" aria-hidden />}
                    onClick={() => setPending({ kind: 'activate' })}
                  >
                    Reactivate
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    leadingIcon={<UserX className="size-4" aria-hidden />}
                    onClick={() => setPending({ kind: 'deactivate' })}
                  >
                    Deactivate
                  </Button>
                )
              ) : null}
              <Button
                leadingIcon={<Pencil className="size-4" aria-hidden />}
                onClick={() => setEditing(true)}
              >
                Edit
              </Button>
            </div>
          ) : null
        }
      />

      <QueryBlock query={teacher} label="teacher">
        {(data) => (
          <>
            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader
                  icon={IdCard}
                  title="Details"
                  actions={<AccountBadge status={data.account_status} />}
                />
                <CardBody className="py-1">
                  <DescriptionList
                    items={[
                      { label: 'Email', value: data.email },
                      { label: 'Phone', value: data.phone ?? '–' },
                      { label: 'Department', value: data.department_name ?? '–' },
                      { label: 'Qualification', value: data.qualification ?? '–' },
                      { label: 'Joined', value: formatDate(data.joined_on) },
                      { label: 'Last sign-in', value: formatDateTime(data.last_login_at) },
                    ]}
                  />
                </CardBody>
              </Card>
              <GrantsCard teacher={data} onSaved={refresh} />
            </div>

            <Card className="mt-6">
              <CardHeader
                icon={NotebookPen}
                title="Teaching assignments"
                description="Classes this teacher can mark attendance and enter marks for."
                actions={
                  canAssign && data.status === 'active' && data.account_status !== 'disabled' ? (
                    <Button
                      size="sm"
                      leadingIcon={<Plus className="size-4" aria-hidden />}
                      onClick={() => setAssigning(true)}
                    >
                      Assign
                    </Button>
                  ) : null
                }
              />
              <AssignmentTable
                assignments={data.assignments}
                showTeacher={false}
                onEnd={canAssign ? (a) => setPending({ kind: 'end', assignment: a }) : undefined}
              />
            </Card>
          </>
        )}
      </QueryBlock>

      <DialogPresence>
        {editing && t ? (
          <TeacherFormModal
            teacher={t}
            onClose={() => setEditing(false)}
            onSaved={async () => {
              setEditing(false);
              toast.success('Teacher updated');
              await refresh();
            }}
          />
        ) : null}
      </DialogPresence>
      <DialogPresence>
        {assigning ? (
          <AssignmentFormModal
            teacherId={teacherId}
            onClose={() => setAssigning(false)}
            onSaved={async () => {
              setAssigning(false);
              toast.success('Assignment created');
              await refresh();
            }}
          />
        ) : null}
      </DialogPresence>

      <ConfirmDialog
        open={pending !== null}
        title={
          pending?.kind === 'end'
            ? 'End this assignment?'
            : pending?.kind === 'deactivate'
              ? `Deactivate ${t?.full_name}?`
              : `Reactivate ${t?.full_name}?`
        }
        confirmLabel={
          pending?.kind === 'end'
            ? 'End assignment'
            : pending?.kind === 'deactivate'
              ? `Deactivate ${t?.full_name ?? ''}`
              : `Reactivate ${t?.full_name ?? ''}`
        }
        tone={pending?.kind === 'activate' ? 'primary' : 'danger'}
        busy={act.isPending}
        onConfirm={() => pending && act.mutate(pending)}
        onCancel={() => setPending(null)}
      >
        {pending?.kind === 'end'
          ? 'The teacher loses access to this class from today. Past attendance and marks are kept.'
          : pending?.kind === 'deactivate'
            ? 'They are signed out everywhere and cannot sign in. Their records and history are kept.'
            : 'They can sign in again with their existing password.'}
      </ConfirmDialog>
    </>
  );
}

export function AssignmentTable({
  assignments,
  showTeacher,
  onEnd,
}: {
  assignments: Assignment[];
  showTeacher: boolean;
  onEnd?: (assignment: Assignment) => void;
}) {
  if (assignments.length === 0) {
    return (
      <EmptyState
        title="No assignments"
        description="Assign the teacher to a subject of a division."
      />
    );
  }
  return (
    <Table caption="Teaching assignments">
      <thead>
        <tr>
          {showTeacher ? <Th>Teacher</Th> : null}
          <Th>Class</Th>
          <Th>Subject</Th>
          <Th>Year</Th>
          <Th>Period</Th>
          <Th>Status</Th>
          {onEnd ? <Th className="text-right">Actions</Th> : null}
        </tr>
      </thead>
      <tbody>
        {assignments.map((a) => (
          <Tr key={a.id}>
            {showTeacher ? (
              <Td>
                <PersonCell name={a.teacher_name} to={`/teachers/${a.teacher_id}`} />
              </Td>
            ) : null}
            <Td>
              {divisionLabel(a.division_name)} ({a.division_code}) · Sem {a.semester_number}
            </Td>
            <Td>
              {a.assignment_type === 'class_teacher' ? (
                <Badge tone="info">Class teacher</Badge>
              ) : (
                `${a.subject_code} ${a.subject_name}`
              )}
            </Td>
            <Td>{a.academic_year}</Td>
            <Td className="whitespace-nowrap">
              {a.starts_on
                ? `${formatDate(a.starts_on)} – ${a.ends_on ? formatDate(a.ends_on) : 'now'}`
                : a.ends_on
                  ? `Until ${formatDate(a.ends_on)}`
                  : 'No dates set'}
            </Td>
            <Td>
              <Badge tone={a.is_active ? 'success' : 'neutral'}>
                {a.is_active ? 'Active' : 'Ended'}
              </Badge>
            </Td>
            {onEnd ? (
              <Td className="text-right">
                {a.is_active ? (
                  <Button variant="ghost" size="sm" onClick={() => onEnd(a)}>
                    End
                  </Button>
                ) : null}
              </Td>
            ) : null}
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

function GrantsCard({ teacher, onSaved }: { teacher: TeacherDetail; onSaved(): Promise<unknown> }) {
  const { api, can } = useAuth();
  const toast = useToast();
  const grants = useQuery({
    queryKey: ['admin', 'grants', teacher.profile_id],
    queryFn: ({ signal }) => api.admin.grants.get(teacher.profile_id, signal),
  });
  const [draft, setDraft] = useState<Permission[] | null>(null);
  const selected = draft ?? grants.data?.granted ?? [];
  const save = useMutation({
    mutationFn: () => api.admin.grants.set(teacher.profile_id, selected),
    onSuccess: async () => {
      setDraft(null);
      toast.success('Permissions saved', 'They apply from the teacher’s next request.');
      await onSaved();
    },
    onError: (e) => toast.error('Permissions not saved', problemText(e)),
  });
  const editable = can('users.manage');

  return (
    <Card>
      <CardHeader
        icon={KeyRound}
        tone="accent"
        title="Extra permissions"
        description="On top of the Teacher role. Only these permissions can be granted to teachers."
      />
      <CardBody>
        <QueryBlock query={grants} label="permissions">
          {(data) => (
            <div className="flex flex-col gap-3">
              {data.grantable.map((permission) => (
                <CheckboxField
                  key={permission}
                  label={permissionLabel(permission)}
                  hint={permission}
                  disabled={!editable || save.isPending}
                  checked={selected.includes(permission)}
                  onChange={(e) =>
                    setDraft(
                      e.target.checked
                        ? [...selected, permission]
                        : selected.filter((p) => p !== permission),
                    )
                  }
                />
              ))}
              {editable ? (
                <div className="flex gap-2 pt-1">
                  <Button
                    size="sm"
                    disabled={draft === null}
                    loading={save.isPending}
                    onClick={() => save.mutate()}
                  >
                    Save permissions
                  </Button>
                  {draft !== null ? (
                    <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                      Discard changes
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
        </QueryBlock>
      </CardBody>
    </Card>
  );
}
