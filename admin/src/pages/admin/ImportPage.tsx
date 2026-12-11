import { ApiClientError, type ImportReport, type ImportResult } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  StatCard,
  Table,
  Td,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, FileSpreadsheet, FileWarning, Upload } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { AdminHeader } from '../../components/ListParts';
import { problemText } from '../../lib/admin';

type Mode = 'all_or_nothing' | 'valid_only';
const MAX_BYTES = 2 * 1024 * 1024;

/**
 * Student import: upload → server-side validation report (nothing written) →
 * commit. The commit re-validates on the server; this page never trusts its preview.
 */
export function ImportPage() {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [mode, setMode] = useState<Mode>('all_or_nothing');
  const [confirmWarnings, setConfirmWarnings] = useState(false);

  const template = useMutation({
    mutationFn: () => api.admin.imports.template(),
    onSuccess: ({ blob, fileName }) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName ?? 'student-import-template.csv';
      link.click();
      URL.revokeObjectURL(url);
    },
    onError: (e) => toast.error('The template could not be downloaded', problemText(e)),
  });

  const preview = useMutation({
    mutationFn: (f: File) => api.admin.imports.preview(f, f.name),
    onSuccess: (r) => {
      setReport(r);
      setResult(null);
      setConfirmWarnings(false);
    },
    onError: () => setReport(null),
  });

  const commit = useMutation({
    mutationFn: () => api.admin.imports.commit(file!, file!.name, mode, confirmWarnings),
    onSuccess: async (r) => {
      setResult(r);
      setReport(null);
      toast.success(`${r.imported} student${r.imported === 1 ? '' : 's'} imported`);
      await queryClient.invalidateQueries({ queryKey: ['students'] });
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (e) => {
      // all_or_nothing refused: the server sends the fresh report in the details.
      if (e instanceof ApiClientError && e.code === 'import_invalid' && isReport(e.details)) {
        setReport(e.details);
      }
    },
  });

  function choose(f: File | null) {
    setResult(null);
    setReport(null);
    preview.reset();
    commit.reset();
    setFileError(null);
    if (!f) return setFile(null);
    if (!/\.(csv|xlsx)$/i.test(f.name)) {
      setFile(null);
      return setFileError('Choose a .csv or .xlsx file.');
    }
    if (f.size > MAX_BYTES) {
      setFile(null);
      return setFileError('The file is larger than 2 MB. Split it into smaller files.');
    }
    setFile(f);
    preview.mutate(f);
  }

  const blocking = report ? report.missing_columns.length > 0 || report.valid_rows === 0 : true;
  const hasErrors = (report?.error_rows ?? 0) > 0;
  const needsConfirm = (report?.warnings.length ?? 0) > 0 && !confirmWarnings;
  const canCommit =
    !!file && !!report && !blocking && !needsConfirm && !(hasErrors && mode === 'all_or_nothing');

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Students', to: '/students' }, { label: 'Import' }]}
        title="Import students"
        description="Add many students at once from a CSV or Excel file. Every row is checked before anything is saved."
        actions={
          <Button
            variant="secondary"
            loading={template.isPending}
            leadingIcon={<Download className="size-4" aria-hidden />}
            onClick={() => template.mutate()}
          >
            Download template
          </Button>
        }
      />

      <Card>
        <CardHeader
          title="1. Choose a file"
          description="CSV (UTF-8) or Excel .xlsx, up to 2 MB and 2,000 rows."
        />
        <CardBody>
          <div
            className="flex flex-col items-center gap-3 rounded-card border-2 border-dashed border-line-strong px-4 py-8 text-center"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              choose(e.dataTransfer.files[0] ?? null);
            }}
          >
            <FileSpreadsheet className="size-8 text-ink-faint" aria-hidden />
            <p className="text-sm text-ink-muted">
              {file ? (
                <>
                  <span className="font-medium text-ink">{file.name}</span> ·{' '}
                  {(file.size / 1024).toFixed(1)} KB
                </>
              ) : (
                'Drop a file here, or choose one.'
              )}
            </p>
            <label htmlFor={inputId} className="sr-only">
              Student file
            </label>
            <input
              ref={inputRef}
              id={inputId}
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              onChange={(e) => {
                choose(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
            />
            <Button
              variant="secondary"
              loading={preview.isPending}
              leadingIcon={<Upload className="size-4" aria-hidden />}
              onClick={() => inputRef.current?.click()}
            >
              {file ? 'Choose another file' : 'Choose file'}
            </Button>
          </div>
          {fileError ? (
            <Alert tone="danger" className="mt-4" title="That file cannot be used">
              {fileError}
            </Alert>
          ) : null}
          {preview.isError ? (
            <Alert tone="danger" className="mt-4" title="The file could not be read">
              {problemText(preview.error)}
            </Alert>
          ) : null}
        </CardBody>
      </Card>

      {result ? <ImportSummary result={result} onAnother={() => choose(null)} /> : null}

      {report ? (
        <>
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            <StatCard label="Rows in file" value={report.total_rows} icon={FileSpreadsheet} />
            <StatCard
              label="Ready to import"
              value={report.valid_rows}
              icon={CheckCircle2}
              tone="success"
            />
            <StatCard
              label="Rows with errors"
              value={report.error_rows}
              icon={FileWarning}
              tone={report.error_rows ? 'danger' : 'neutral'}
            />
          </div>

          <Card className="mt-6">
            <CardHeader
              title="2. Check the report"
              description={`${report.file_name} — nothing has been saved yet.`}
            />
            <CardBody className="flex flex-col gap-4">
              {report.missing_columns.length > 0 ? (
                <Alert tone="danger" title="Required columns are missing">
                  Add these columns and upload again: {report.missing_columns.join(', ')}.
                </Alert>
              ) : null}
              {report.unknown_columns.length > 0 ? (
                <Alert tone="info" title="Some columns are ignored">
                  These columns are not part of the import and will not be saved:{' '}
                  {report.unknown_columns.join(', ')}.
                </Alert>
              ) : null}
              {report.errors.length > 0 ? (
                <div>
                  <h3 className="mb-2 text-sm font-semibold text-ink">
                    Errors ({report.errors.length})
                  </h3>
                  <div className="max-h-80 overflow-y-auto rounded-card border border-line">
                    <Table caption="Import errors">
                      <thead>
                        <tr>
                          <Th className="w-20">Row</Th>
                          <Th className="w-48">Column</Th>
                          <Th>Problem</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.errors.map((e, i) => (
                          <Tr key={`${e.row}-${e.column}-${i}`}>
                            <Td className="tabular-nums">{e.row}</Td>
                            <Td>
                              <code className="text-xs">{e.column}</code>
                            </Td>
                            <Td>{e.message}</Td>
                          </Tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                </div>
              ) : null}
              {report.warnings.length > 0 ? (
                <Alert tone="warning" title={`Possible duplicates (${report.warnings.length})`}>
                  <ul className="mt-1 list-disc pl-5">
                    {report.warnings.map((w) => (
                      <li key={w.row}>
                        Row {w.row}: {w.message}{' '}
                        {w.matches.map((m) => (
                          <Link
                            key={m.id}
                            to={`/students/${m.id}`}
                            target="_blank"
                            className="font-medium underline"
                          >
                            {m.full_name} ({m.enrollment_no})
                          </Link>
                        ))}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3">
                    <CheckboxField
                      label="These are different people; import them anyway"
                      checked={confirmWarnings}
                      onChange={(e) => setConfirmWarnings(e.target.checked)}
                    />
                  </div>
                </Alert>
              ) : null}

              <div>
                <h3 className="mb-2 text-sm font-semibold text-ink">Preview</h3>
                <div className="max-h-96 overflow-y-auto rounded-card border border-line">
                  <Table caption="Rows in the file">
                    <thead>
                      <tr>
                        <Th className="w-20">Row</Th>
                        <Th>Enrollment no.</Th>
                        <Th>Name</Th>
                        <Th>Course</Th>
                        <Th>Division · roll</Th>
                        <Th>Guardian</Th>
                        <Th>Check</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.preview.map((r) => (
                        <Tr key={r.row}>
                          <Td className="tabular-nums">{r.row}</Td>
                          <Td className="tabular-nums">{r.enrollment_no ?? '–'}</Td>
                          <Td>{r.full_name ?? '–'}</Td>
                          <Td>{r.course_code ?? '–'}</Td>
                          <Td>
                            {r.division_code ? `${r.division_code} · ${r.roll_no ?? '–'}` : '–'}
                          </Td>
                          <Td>{r.guardian_name ?? '–'}</Td>
                          <Td>
                            <Badge tone={r.valid ? 'success' : 'danger'}>
                              {r.valid ? 'OK' : 'Error'}
                            </Badge>
                          </Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              </div>
            </CardBody>
          </Card>

          <Card className="mt-6">
            <CardHeader title="3. Import" />
            <CardBody className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-1 text-sm font-medium text-ink">
                  When some rows have errors
                </legend>
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="radio"
                    name="mode"
                    className="mt-1 size-4 accent-brand-700"
                    checked={mode === 'all_or_nothing'}
                    onChange={() => setMode('all_or_nothing')}
                  />
                  <span>
                    <span className="font-medium text-ink">
                      Import nothing until every row is correct
                    </span>
                    <span className="block text-ink-muted">
                      Recommended. Fix the file and upload it again.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="radio"
                    name="mode"
                    className="mt-1 size-4 accent-brand-700"
                    checked={mode === 'valid_only'}
                    onChange={() => setMode('valid_only')}
                  />
                  <span>
                    <span className="font-medium text-ink">
                      Import the correct rows and skip the others
                    </span>
                    <span className="block text-ink-muted">
                      Skipped rows are listed afterwards.
                    </span>
                  </span>
                </label>
              </fieldset>
              {commit.isError ? (
                <Alert tone="danger" title="Nothing was imported">
                  {problemText(commit.error)}
                </Alert>
              ) : null}
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  loading={commit.isPending}
                  disabled={!canCommit}
                  onClick={() => commit.mutate()}
                >
                  Import {mode === 'valid_only' ? report.valid_rows : report.total_rows} student
                  {(mode === 'valid_only' ? report.valid_rows : report.total_rows) === 1 ? '' : 's'}
                </Button>
                {!canCommit ? (
                  <p className="text-sm text-ink-muted">
                    {blocking
                      ? 'There is nothing that can be imported.'
                      : hasErrors && mode === 'all_or_nothing'
                        ? 'Fix the errors, or choose to skip the rows with errors.'
                        : needsConfirm
                          ? 'Confirm the possible duplicates above first.'
                          : null}
                  </p>
                ) : null}
              </div>
            </CardBody>
          </Card>
        </>
      ) : null}
    </>
  );
}

function ImportSummary({ result, onAnother }: { result: ImportResult; onAnother(): void }) {
  return (
    <Card className="mt-6">
      <CardHeader
        title="Import finished"
        description={result.file_name}
        actions={
          <Button size="sm" variant="secondary" onClick={onAnother}>
            Import another file
          </Button>
        }
      />
      <CardBody className="flex flex-col gap-4">
        <ul className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <SummaryItem count={result.imported} one="student added" many="students added" />
          <SummaryItem
            count={result.enrolled}
            one="enrolled in a division"
            many="enrolled in a division"
          />
          <SummaryItem count={result.parents_created} one="parent created" many="parents created" />
          <SummaryItem count={result.guardians_linked} one="guardian link" many="guardian links" />
          <SummaryItem count={result.skipped} one="row skipped" many="rows skipped" />
        </ul>
        {result.errors.length > 0 ? (
          <Table caption="Skipped rows">
            <thead>
              <tr>
                <Th className="w-20">Row</Th>
                <Th className="w-48">Column</Th>
                <Th>Problem</Th>
              </tr>
            </thead>
            <tbody>
              {result.errors.map((e, i) => (
                <Tr key={`${e.row}-${i}`}>
                  <Td className="tabular-nums">{e.row}</Td>
                  <Td>
                    <code className="text-xs">{e.column}</code>
                  </Td>
                  <Td>{e.message}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : null}
        <Link to="/students" className="text-sm font-medium text-brand-700 hover:underline">
          Go to students
        </Link>
      </CardBody>
    </Card>
  );
}

function SummaryItem({ count, one, many }: { count: number; one: string; many: string }) {
  return (
    <li>
      <strong className="tabular-nums">{count}</strong> {count === 1 ? one : many}
    </li>
  );
}

function isReport(value: unknown): value is ImportReport {
  return typeof value === 'object' && value !== null && 'preview' in value && 'errors' in value;
}
