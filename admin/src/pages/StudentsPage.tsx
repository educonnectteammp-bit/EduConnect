import type {
  DuplicateMatch,
  StudentDetail,
  StudentInput,
  StudentStatus,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { divisionLabel, statusTone, titleCase } from '@educonnect/screens';
import {
  Badge,
  buttonStyles,
  Button,
  Card,
  CheckboxField,
  EmptyState,
  SelectField,
  SortableTh,
  Table,
  Td,
  TextAreaField,
  TextField,
  Tr,
  useToast,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, Plus, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { DuplicateWarning } from '../components/DuplicateWarning';
import { FormModal } from '../components/FormModal';
import { AdminHeader, ListToolbar, PagedBody } from '../components/ListParts';
import {
  blankToNull,
  duplicateMatches,
  fieldErrorsOf,
  isPossibleDuplicate,
  problemText,
  STUDENT_STATUSES,
  useListState,
} from '../lib/admin';
import { useAcademicOptions } from '../lib/useAcademicOptions';

export function StudentsPage() {
  const { api, hasRole, can } = useAuth();
  const isAdmin = hasRole('SUPER_ADMIN', 'COLLEGE_ADMIN');
  const canManage = isAdmin && can('students.manage');
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListState('name', ['course_id', 'semester_id', 'status']);
  const options = useAcademicOptions(isAdmin);
  const [creating, setCreating] = useState(false);

  const students = useQuery({
    queryKey: ['students', 'list', list.query],
    queryFn: ({ signal }) =>
      api.students.list(
        {
          ...list.query,
          status: (list.filters.status as StudentStatus) || undefined,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
  });

  const semesters = (options.data?.semesters ?? []).filter(
    (s) => !list.filters.course_id || s.course_id === list.filters.course_id,
  );

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Students' }]}
        title="Students"
        description={
          hasRole('TEACHER')
            ? 'Students of the divisions assigned to you.'
            : 'Student records of your institution: admissions, enrollments and guardians.'
        }
        actions={
          canManage ? (
            <>
              <Link to="/students/import" className={buttonStyles({ variant: 'secondary' })}>
                <FileUp className="size-4" aria-hidden />
                Import
              </Link>
              <Button
                leadingIcon={<Plus className="size-4" aria-hidden />}
                onClick={() => setCreating(true)}
              >
                Add student
              </Button>
            </>
          ) : null
        }
      />
      <Card>
        <ListToolbar
          label="Search students"
          placeholder="Name, enrollment no. or email"
          value={list.q}
          onSearch={list.setQuery}
        >
          {isAdmin ? (
            <>
              <SelectField
                label="Course"
                className="min-w-44"
                placeholder="All courses"
                options={(options.data?.courses ?? []).map((c) => ({ value: c.id, label: c.code }))}
                value={list.filters.course_id}
                onChange={(e) => list.setFilters({ course_id: e.target.value, semester_id: '' })}
              />
              <SelectField
                label="Semester"
                className="min-w-52"
                placeholder="All semesters"
                options={semesters.map((s) => ({
                  value: s.id,
                  label: `${s.course_code} · Sem ${s.number} · ${s.academic_year}`,
                }))}
                value={list.filters.semester_id}
                onChange={(e) => list.setFilter('semester_id', e.target.value)}
              />
            </>
          ) : null}
          <SelectField
            label="Status"
            className="min-w-36"
            placeholder="All"
            options={STUDENT_STATUSES.map((s) => ({ value: s, label: titleCase(s) }))}
            value={list.filters.status}
            onChange={(e) => list.setFilter('status', e.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={students}
          label="students"
          columns={5}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<Users className="size-5" aria-hidden />}
              title="No students yet"
              description={
                hasRole('TEACHER')
                  ? 'Students appear once enrolled in a division assigned to you.'
                  : 'Add students one by one or import a CSV / Excel file.'
              }
              action={
                canManage ? (
                  <div className="flex gap-2">
                    <Button onClick={() => setCreating(true)}>Add student</Button>
                    <Link to="/students/import" className={buttonStyles({ variant: 'secondary' })}>
                      Import students
                    </Link>
                  </div>
                ) : null
              }
            />
          }
        >
          {(items) => (
            <Table caption="Students">
              <thead>
                <tr>
                  <SortableTh column="name" sort={list.sort} onSort={list.setSort}>
                    Name
                  </SortableTh>
                  <SortableTh column="enrollment_no" sort={list.sort} onSort={list.setSort}>
                    Enrollment no.
                  </SortableTh>
                  <SortableTh column="course" sort={list.sort} onSort={list.setSort}>
                    Course
                  </SortableTh>
                  <SortableTh column="roll_no" sort={list.sort} onSort={list.setSort}>
                    Class
                  </SortableTh>
                  <SortableTh column="status" sort={list.sort} onSort={list.setSort}>
                    Status
                  </SortableTh>
                </tr>
              </thead>
              <tbody>
                {items.map((student) => (
                  <Tr key={student.id}>
                    <Td>
                      <Link
                        to={`/students/${student.id}`}
                        className="font-medium text-ink hover:text-brand-700 hover:underline"
                      >
                        {student.full_name}
                      </Link>
                      {student.email ? (
                        <p className="text-xs text-ink-muted">{student.email}</p>
                      ) : null}
                    </Td>
                    <Td className="tabular-nums">{student.enrollment_no}</Td>
                    <Td>{student.course_name}</Td>
                    <Td>
                      {student.division_name
                        ? `${divisionLabel(student.division_name)} · Sem ${student.semester_number} · Roll ${student.roll_no}`
                        : '–'}
                    </Td>
                    <Td>
                      <Badge tone={statusTone(student.status)}>{titleCase(student.status)}</Badge>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>

      {creating ? (
        <StudentFormModal
          onClose={() => setCreating(false)}
          onSaved={async (id, inviteSent) => {
            setCreating(false);
            if (inviteSent === false)
              toast.error('Student created, but the invitation email failed');
            else
              toast.success(
                'Student created',
                inviteSent ? 'An invitation to the portal was emailed.' : undefined,
              );
            await queryClient.invalidateQueries({ queryKey: ['students'] });
            await queryClient.invalidateQueries({ queryKey: ['admin', 'dashboard'] });
            void navigate(`/students/${id}`);
          }}
        />
      ) : null}
    </>
  );
}

/** Add a student (optionally enrolled and with a portal sign-in), or edit one. */
export function StudentFormModal({
  student,
  onClose,
  onSaved,
}: {
  student?: StudentDetail;
  onClose(): void;
  onSaved(id: string, inviteSent?: boolean): Promise<void>;
}) {
  const { api } = useAuth();
  const options = useAcademicOptions();
  const [values, setValues] = useState({
    enrollment_no: student?.enrollment_no ?? '',
    full_name: student?.full_name ?? '',
    course_id: student?.course.id ?? '',
    date_of_birth: student?.date_of_birth ?? '',
    gender: student?.gender ?? '',
    email: student?.email ?? '',
    phone: student?.phone ?? '',
    address: student?.address ?? '',
    admission_year: student?.admission_year
      ? String(student.admission_year)
      : String(new Date().getFullYear()),
  });
  const [enrol, setEnrol] = useState({ semester_id: '', division_id: '', roll_no: '' });
  const [createLogin, setCreateLogin] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [duplicates, setDuplicates] = useState<{
    message: string;
    matches: DuplicateMatch[];
  } | null>(null);
  const enrolled = (student?.enrollments.length ?? 0) > 0;

  const save = useMutation({
    mutationFn: async (confirm: boolean) => {
      const body: StudentInput = { ...blankToNull(values), confirm_duplicate: confirm };
      if (student) {
        // A login email goes only when it changed (A-196); it cannot be emptied.
        if (student.has_portal_access && (!body.email || body.email === student.email))
          delete body.email;
        if (enrolled) delete body.course_id;
        const result = await api.admin.students.update(student.id, body);
        return { id: result.id, invite_sent: undefined };
      }
      if (enrol.semester_id) body.enrollment = enrol;
      body.create_login = createLogin;
      return api.admin.students.create(body);
    },
    onSuccess: (r) => onSaved(r.id, r.invite_sent),
    onError: (error) => {
      if (isPossibleDuplicate(error)) {
        setDuplicates({ message: error.message, matches: duplicateMatches<DuplicateMatch>(error) });
        return;
      }
      setDuplicates(null);
      setErrors(fieldErrorsOf(error));
    },
  });

  function field(name: keyof typeof values) {
    return {
      value: values[name],
      error: errors[name],
      onChange: (e: { target: { value: string } }) => {
        setValues((v) => ({ ...v, [name]: e.target.value }));
        setErrors(({ [name]: _cleared, ...rest }) => rest);
        if (name === 'full_name' || name === 'date_of_birth') setDuplicates(null);
      },
    };
  }

  const semesters = (options.data?.semesters ?? []).filter((s) => s.course_id === values.course_id);
  const divisions = (options.data?.divisions ?? []).filter(
    (d) => d.semester_id === enrol.semester_id,
  );
  const known = [
    ...Object.keys(values),
    'semester_id',
    'division_id',
    'roll_no',
    'enrollment',
    'create_login',
  ];
  const general =
    save.isError &&
    !duplicates &&
    !Object.keys(fieldErrorsOf(save.error)).some((k) => known.includes(k))
      ? problemText(save.error)
      : null;

  return (
    <FormModal
      open
      size="lg"
      title={student ? 'Edit student' : 'Add student'}
      description={
        student
          ? `${student.full_name} · ${student.enrollment_no}`
          : 'Fields marked * are required.'
      }
      submitLabel={duplicates ? 'Save anyway' : student ? 'Save changes' : 'Create student'}
      busy={save.isPending}
      error={general}
      onSubmit={() => save.mutate(duplicates !== null)}
      onClose={onClose}
    >
      {duplicates ? (
        <DuplicateWarning
          message={duplicates.message}
          matches={duplicates.matches}
          linkTo={(m) => `/students/${m.id}`}
        />
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Enrollment no. *" required {...field('enrollment_no')} />
        <TextField label="Full name *" required autoComplete="off" {...field('full_name')} />
        <SelectField
          label="Course *"
          required
          disabled={enrolled}
          hint={enrolled ? 'Fixed once the student is enrolled.' : undefined}
          placeholder="Choose a course"
          options={(options.data?.courses ?? []).map((c) => ({
            value: c.id,
            label: `${c.name} (${c.code})`,
          }))}
          {...field('course_id')}
        />
        <TextField label="Admission year" inputMode="numeric" {...field('admission_year')} />
        <TextField label="Date of birth" type="date" {...field('date_of_birth')} />
        <SelectField
          label="Gender"
          placeholder="Not recorded"
          options={['female', 'male', 'other', 'undisclosed'].map((g) => ({
            value: g,
            label: titleCase(g),
          }))}
          {...field('gender')}
        />
        <TextField
          label="Email"
          type="email"
          hint={
            student?.has_portal_access
              ? 'Changing it changes the email they log in with; they verify the new address in Settings.'
              : 'Needed for a portal sign-in.'
          }
          {...field('email')}
        />
        <TextField
          label="Phone"
          type="tel"
          hint="10-digit mobile or +country code."
          {...field('phone')}
        />
      </div>
      <TextAreaField label="Address" rows={2} {...field('address')} />

      {student ? null : (
        <fieldset className="rounded-card border border-line p-4">
          <legend className="px-1 text-sm font-medium text-ink">Enroll now (optional)</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <SelectField
              label="Semester"
              placeholder={values.course_id ? 'Not now' : 'Choose a course first'}
              disabled={!values.course_id}
              options={semesters.map((s) => ({
                value: s.id,
                label: `Sem ${s.number} · ${s.academic_year}`,
              }))}
              value={enrol.semester_id}
              error={errors.semester_id}
              onChange={(e) =>
                setEnrol({ semester_id: e.target.value, division_id: '', roll_no: enrol.roll_no })
              }
            />
            <SelectField
              label="Division"
              placeholder="Choose"
              disabled={!enrol.semester_id}
              options={divisions.map((d) => ({ value: d.id, label: d.code }))}
              value={enrol.division_id}
              error={errors.division_id}
              onChange={(e) => setEnrol({ ...enrol, division_id: e.target.value })}
            />
            <TextField
              label="Roll no."
              inputMode="numeric"
              disabled={!enrol.semester_id}
              value={enrol.roll_no}
              error={errors.roll_no}
              onChange={(e) => setEnrol({ ...enrol, roll_no: e.target.value })}
            />
          </div>
        </fieldset>
      )}
      {student ? null : (
        <CheckboxField
          label="Create a portal sign-in and email an invitation"
          hint="Requires an email address. You can also do this later."
          checked={createLogin}
          onChange={(e) => setCreateLogin(e.target.checked)}
        />
      )}
    </FormModal>
  );
}
