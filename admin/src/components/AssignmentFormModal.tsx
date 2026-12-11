import type { AssignmentInput } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { SelectField, TextField } from '@educonnect/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { fieldErrorsOf, problemText } from '../lib/admin';
import { useAcademicOptions } from '../lib/useAcademicOptions';
import { FormModal } from './FormModal';

/**
 * Assign a teacher to a subject of a division (or as its class teacher). Subjects
 * offered are those of the division's course and semester number.
 */
export function AssignmentFormModal({
  teacherId,
  onClose,
  onSaved,
}: {
  /** Fixed teacher (from the teacher's page); omit to choose one. */
  teacherId?: string;
  onClose(): void;
  onSaved(): Promise<void> | void;
}) {
  const { api } = useAuth();
  const options = useAcademicOptions();
  const teachers = useQuery({
    queryKey: ['admin', 'teachers', 'choices'],
    queryFn: ({ signal }) => api.admin.teachers.list({ page_size: 100, status: 'active' }, signal),
    enabled: !teacherId,
  });
  const [values, setValues] = useState({
    teacher_id: teacherId ?? '',
    division_id: '',
    assignment_type: 'subject' as AssignmentInput['assignment_type'],
    subject_id: '',
    starts_on: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const division = options.data?.divisions.find((d) => d.id === values.division_id);
  const subjects = useMemo(
    () =>
      (options.data?.subjects ?? []).filter(
        (s) =>
          division &&
          s.course_id === division.course_id &&
          s.semester_number === division.semester_number,
      ),
    [options.data, division],
  );

  const save = useMutation({
    mutationFn: () =>
      api.admin.assignments.create({
        teacher_id: values.teacher_id,
        division_id: values.division_id,
        assignment_type: values.assignment_type,
        subject_id: values.assignment_type === 'subject' ? values.subject_id || null : null,
        starts_on: values.starts_on || null,
      }),
    onSuccess: () => onSaved(),
    onError: (error) => setErrors(fieldErrorsOf(error)),
  });

  function set(name: keyof typeof values, value: string) {
    setValues((previous) => ({
      ...previous,
      [name]: value,
      ...(name === 'division_id' ? { subject_id: '' } : {}),
    }));
    setErrors(({ [name]: _cleared, ...rest }) => rest);
  }

  const known = ['teacher_id', 'division_id', 'assignment_type', 'subject_id', 'starts_on'];
  const general =
    save.isError && !Object.keys(fieldErrorsOf(save.error)).some((k) => known.includes(k))
      ? problemText(save.error)
      : null;

  return (
    <FormModal
      open
      title="Assign teacher"
      description="The teacher can then mark attendance and enter marks for this class."
      submitLabel="Create assignment"
      busy={save.isPending}
      error={general}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      {teacherId ? null : (
        <SelectField
          label="Teacher"
          required
          placeholder="Choose a teacher"
          options={(teachers.data?.items ?? []).map((t) => ({
            value: t.id,
            label: `${t.full_name} (${t.employee_no})`,
          }))}
          value={values.teacher_id}
          error={errors.teacher_id}
          onChange={(e) => set('teacher_id', e.target.value)}
        />
      )}
      <SelectField
        label="Division"
        required
        placeholder="Choose a division"
        options={(options.data?.divisions ?? []).map((d) => ({
          value: d.id,
          label: `${d.code} · Semester ${d.semester_number} · ${d.academic_year}`,
        }))}
        value={values.division_id}
        error={errors.division_id}
        onChange={(e) => set('division_id', e.target.value)}
      />
      <SelectField
        label="Role in the division"
        options={[
          { value: 'subject', label: 'Subject teacher' },
          { value: 'class_teacher', label: 'Class teacher' },
        ]}
        value={values.assignment_type}
        error={errors.assignment_type}
        onChange={(e) => set('assignment_type', e.target.value)}
      />
      {values.assignment_type === 'subject' ? (
        <SelectField
          label="Subject"
          required
          placeholder={division ? 'Choose a subject' : 'Choose a division first'}
          disabled={!division}
          hint={
            division && subjects.length === 0 ? 'This semester has no subjects yet.' : undefined
          }
          options={subjects.map((s) => ({ value: s.id, label: `${s.code} ${s.name}` }))}
          value={values.subject_id}
          error={errors.subject_id}
          onChange={(e) => set('subject_id', e.target.value)}
        />
      ) : null}
      <TextField
        label="Starts on"
        type="date"
        hint="Optional. Defaults to today."
        value={values.starts_on}
        error={errors.starts_on}
        onChange={(e) => set('starts_on', e.target.value)}
      />
    </FormModal>
  );
}
