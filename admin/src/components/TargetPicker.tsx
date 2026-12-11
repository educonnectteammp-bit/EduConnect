import type { TargetInput, TargetOptions, TargetType } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { Button, SelectField, TextField } from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { TARGET_TYPE_LABEL } from '../lib/comms';

/** A chosen group with the words to show for it. */
export interface PickedTarget extends TargetInput {
  label: string;
}

function choicesFor(options: TargetOptions, type: TargetType) {
  switch (type) {
    case 'department':
      return options.departments.map((d) => ({ value: d.id, label: `${d.name} (${d.code})` }));
    case 'course':
      return options.courses.map((c) => ({ value: c.id, label: `${c.name} (${c.code})` }));
    case 'semester':
      return options.semesters.map((s) => ({
        value: s.id,
        label: `${s.course_code} semester ${s.number} (${s.academic_year})${s.is_current ? ' · current' : ''}`,
      }));
    case 'division':
      return options.divisions.map((d) => ({
        value: d.id,
        label: `${d.code} · ${d.course_code} semester ${d.semester_number}`,
      }));
    case 'student':
      return options.students.map((s) => ({
        value: s.id,
        label: `${s.full_name} (${s.enrollment_no}) · ${s.division_code}`,
      }));
    default:
      return [];
  }
}

/** Administrators find one student with the student search. */
function StudentSearch({ onPick }: { onPick(target: PickedTarget): void }) {
  const { api } = useAuth();
  const [q, setQ] = useState('');
  const term = q.trim();
  const found = useQuery({
    queryKey: ['students', 'pick', term],
    queryFn: ({ signal }) => api.students.list({ q: term, page_size: 8 }, signal),
    enabled: term.length >= 2,
  });
  return (
    <div className="flex min-w-60 flex-1 flex-col gap-2">
      <TextField
        label="Find a student"
        type="search"
        placeholder="Name or enrollment number"
        value={q}
        onChange={(event) => setQ(event.target.value)}
      />
      {term.length >= 2 && found.data ? (
        found.data.items.length === 0 ? (
          <p className="text-sm text-ink-muted">No student matches.</p>
        ) : (
          <ul
            className="flex flex-col rounded-control border border-line"
            aria-label="Students found"
          >
            {found.data.items.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left text-sm hover:bg-subtle/60"
                  onClick={() => {
                    onPick({
                      target_type: 'student',
                      target_id: s.id,
                      label: `${s.full_name} (${s.enrollment_no})`,
                    });
                    setQ('');
                  }}
                >
                  {s.full_name} <span className="text-ink-muted">· {s.enrollment_no}</span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}

/**
 * Choose who a form or announcement is for. The choices come from the server, which
 * limits teachers to their own divisions and students and checks the result again.
 */
export function TargetPicker({
  options,
  value,
  onChange,
  error,
}: {
  options: TargetOptions;
  value: PickedTarget[];
  onChange(next: PickedTarget[]): void;
  error?: string;
}) {
  const [type, setType] = useState<TargetType>(options.target_types[0] ?? 'division');
  const [choice, setChoice] = useState('');
  const isAdminSearch = type === 'student' && options.students.length === 0;
  const choices = choicesFor(options, type);

  function add(target: PickedTarget) {
    const exists = value.some(
      (t) =>
        t.target_type === target.target_type &&
        (t.target_id ?? null) === (target.target_id ?? null),
    );
    if (!exists) onChange([...value, target]);
    setChoice('');
  }

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 text-sm font-medium text-ink">Who is it for?</legend>
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label="Chosen groups">
          {value.map((t) => (
            <li
              key={`${t.target_type}:${t.target_id ?? 'all'}`}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-subtle/50 py-1 pr-1 pl-3 text-sm"
            >
              <span className="text-ink-muted">{TARGET_TYPE_LABEL[t.target_type]}:</span> {t.label}
              <button
                type="button"
                className="rounded-full p-1 hover:bg-subtle"
                aria-label={`Remove ${t.label}`}
                onClick={() => onChange(value.filter((other) => other !== t))}
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-muted">No group chosen yet.</p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <SelectField
          label="Group type"
          options={options.target_types.map((t) => ({ value: t, label: TARGET_TYPE_LABEL[t] }))}
          value={type}
          onChange={(event) => {
            setType(event.target.value as TargetType);
            setChoice('');
          }}
        />
        {type === 'institution' ? (
          <Button
            variant="secondary"
            leadingIcon={<Plus className="size-4" aria-hidden />}
            onClick={() =>
              add({ target_type: 'institution', target_id: null, label: 'Whole college' })
            }
          >
            Add whole college
          </Button>
        ) : isAdminSearch ? (
          <StudentSearch onPick={add} />
        ) : (
          <>
            <SelectField
              label={TARGET_TYPE_LABEL[type]}
              placeholder="Choose…"
              options={choices}
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
            />
            <Button
              variant="secondary"
              disabled={!choice}
              leadingIcon={<Plus className="size-4" aria-hidden />}
              onClick={() =>
                add({
                  target_type: type,
                  target_id: choice,
                  label: choices.find((c) => c.value === choice)?.label ?? choice,
                })
              }
            >
              Add
            </Button>
          </>
        )}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
