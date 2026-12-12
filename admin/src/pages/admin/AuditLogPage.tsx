import type { AuditEntry } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDateTime, roleLabel } from '@educonnect/screens';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  SelectField,
  Table,
  Td,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { FileDown, FileSpreadsheet, ScrollText } from 'lucide-react';
import { useState } from 'react';
import { AdminHeader, ListToolbar, PagedBody } from '../../components/ListParts';
import { fieldErrorsOf, problemText, useListState } from '../../lib/admin';
import { saveFile } from '../../lib/attendance';

const OUTCOME_TONES = { success: 'success', denied: 'warning', failure: 'danger' } as const;

/** Every change made through the API, newest first. Read-only. */
export function AuditLogPage() {
  const { api } = useAuth();
  const list = useListState('', ['action', 'outcome', 'entity_type', 'from', 'to']);
  const [open, setOpen] = useState<AuditEntry | null>(null);
  const { sort: _unused, ...query } = list.query;

  const facets = useQuery({
    queryKey: ['admin', 'audit', 'facets'],
    queryFn: ({ signal }) => api.admin.auditLogs.facets(signal),
    staleTime: 60_000,
  });
  const entries = useQuery({
    queryKey: ['admin', 'audit', query],
    queryFn: ({ signal }) => api.admin.auditLogs.list(query, signal),
    placeholderData: keepPreviousData,
  });
  const dateErrors = fieldErrorsOf(entries.error);
  const toast = useToast();
  // The same filters as the screen; the first 5000 entries. The download is audited.
  const exportFile = useMutation({
    mutationFn: (format: 'csv' | 'pdf') => {
      const { page: _page, page_size: _size, ...filters } = query;
      return api.admin.auditLogs.download(filters, format);
    },
    onSuccess: ({ blob, fileName }, format) => saveFile(blob, fileName ?? `audit-log.${format}`),
    onError: (e) => toast.error('The audit log could not be downloaded', problemText(e)),
  });

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'System' }, { label: 'Audit log' }]}
        title="Audit log"
        description="Who changed what and when. Entries cannot be edited or deleted."
        actions={
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<FileSpreadsheet className="size-4" aria-hidden />}
              loading={exportFile.isPending && exportFile.variables === 'csv'}
              disabled={exportFile.isPending}
              onClick={() => exportFile.mutate('csv')}
            >
              Download CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<FileDown className="size-4" aria-hidden />}
              loading={exportFile.isPending && exportFile.variables === 'pdf'}
              disabled={exportFile.isPending}
              onClick={() => exportFile.mutate('pdf')}
            >
              Download PDF
            </Button>
          </div>
        }
      />
      <Card>
        <ListToolbar
          label="Search the log"
          placeholder="Action, name or email"
          value={list.q}
          onSearch={list.setQuery}
        >
          <SelectField
            label="Action"
            className="min-w-48"
            placeholder="All actions"
            options={(facets.data?.actions ?? []).map((a) => ({ value: a, label: a }))}
            value={list.filters.action}
            onChange={(e) => list.setFilter('action', e.target.value)}
          />
          <SelectField
            label="Record type"
            className="min-w-40"
            placeholder="All"
            options={(facets.data?.entity_types ?? []).map((a) => ({ value: a, label: a }))}
            value={list.filters.entity_type}
            onChange={(e) => list.setFilter('entity_type', e.target.value)}
          />
          <SelectField
            label="Outcome"
            className="min-w-32"
            placeholder="All"
            options={[
              { value: 'success', label: 'Success' },
              { value: 'denied', label: 'Denied' },
              { value: 'failure', label: 'Failure' },
            ]}
            value={list.filters.outcome}
            onChange={(e) => list.setFilter('outcome', e.target.value)}
          />
          <TextField
            label="From"
            type="date"
            className="w-40"
            max={list.filters.to || undefined}
            value={list.filters.from}
            error={dateErrors.from}
            onChange={(e) => list.setFilter('from', e.target.value)}
          />
          <TextField
            label="To"
            type="date"
            className="w-40"
            min={list.filters.from || undefined}
            value={list.filters.to}
            error={dateErrors.to}
            onChange={(e) => list.setFilter('to', e.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={entries}
          label="audit entries"
          columns={5}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<ScrollText className="size-5" aria-hidden />}
              title="No audit entries yet"
            />
          }
        >
          {(items) => (
            <Table caption="Audit log">
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Who</Th>
                  <Th>Action</Th>
                  <Th>Outcome</Th>
                  <Th className="text-right">Details</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((entry) => (
                  <Tr key={entry.id}>
                    <Td className="whitespace-nowrap">{formatDateTime(entry.occurred_at)}</Td>
                    <Td>
                      {entry.actor_name ?? 'System'}
                      <p className="text-xs text-ink-muted">
                        {entry.actor_role ? roleLabel(entry.actor_role) : ''}
                        {entry.actor_email ? ` · ${entry.actor_email}` : ''}
                      </p>
                    </Td>
                    <Td>
                      <code className="text-xs">{entry.action}</code>
                      {entry.entity_type ? (
                        <p className="text-xs text-ink-muted">{entry.entity_type}</p>
                      ) : null}
                    </Td>
                    <Td>
                      <Badge tone={OUTCOME_TONES[entry.outcome]}>{entry.outcome}</Badge>
                    </Td>
                    <Td className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => setOpen(entry)}>
                        View
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>

      <Modal
        open={open !== null}
        title={open?.action ?? ''}
        description={open ? formatDateTime(open.occurred_at) : undefined}
        size="lg"
        onClose={() => setOpen(null)}
        footer={
          <Button variant="secondary" onClick={() => setOpen(null)}>
            Close
          </Button>
        }
      >
        {open ? (
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="text-ink-muted">Actor</dt>
            <dd>{open.actor_name ? `${open.actor_name} (${open.actor_email})` : 'System'}</dd>
            <dt className="text-ink-muted">Record</dt>
            <dd className="break-all">
              {open.entity_type ? `${open.entity_type} ${open.entity_id ?? ''}` : '–'}
            </dd>
            <dt className="text-ink-muted">IP address</dt>
            <dd>{open.ip_address ?? '–'}</dd>
            <dt className="text-ink-muted">Request</dt>
            <dd className="break-all">{open.request_id ?? '–'}</dd>
            <dt className="text-ink-muted">Device</dt>
            <dd className="break-all">{open.user_agent ?? '–'}</dd>
            <dt className="text-ink-muted">Details</dt>
            <dd>
              <pre className="max-h-72 overflow-auto rounded-control bg-subtle p-3 text-xs">
                {JSON.stringify(open.metadata, null, 2)}
              </pre>
            </dd>
          </dl>
        ) : null}
      </Modal>
    </>
  );
}
