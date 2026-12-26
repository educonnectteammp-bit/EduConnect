/** Forms the college sent, with their state, and fee receipts (families). */
import type { PortalFormItem } from '@educonnect/api-client';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@/components/Icon';
import {
  Badge,
  Button,
  Card,
  DateTile,
  EmptyState,
  ErrorState,
  IconTile,
  LoadingCards,
  Page,
  PanelList,
  PanelRow,
  StatCard,
  StatGrid,
  T,
} from '@/components/ui';
import { api } from '@/lib/api';
import { openPrivateFile } from '@/lib/files';
import { errorMessage, formatDateTime } from '@/lib/format';
import { familyFormStatus } from '@/lib/labels';
import { openPortal } from '@/lib/portal';
import { useTheme } from '@/lib/theme';

function dueText(item: PortalFormItem): string {
  if (!item.due_at) return 'No closing date';
  return `${item.is_overdue ? 'Was due' : 'Due'} ${formatDateTime(item.due_at)}`;
}

/** Forms assigned to the signed-in student, or to the parent's children. */
export function FormsScreen() {
  const { c } = useTheme();
  const q = useQuery({
    queryKey: ['portal', 'forms'],
    queryFn: ({ signal }) => api().forms.portal.list({}, signal),
  });
  return (
    <Page
      crumbs={[{ label: 'Forms' }]}
      title="Forms"
      description="Forms the college has asked you to fill in, with their deadlines and review results."
      refreshing={q.isRefetching}
      onRefresh={() => void q.refetch()}
    >
      {q.isPending ? (
        <LoadingCards label="Loading forms" />
      ) : q.error ? (
        <ErrorState
          title="Your forms could not be loaded"
          message={errorMessage(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <>
          <StatGrid>
            <StatCard
              label="To do"
              value={String(q.data.summary.to_do)}
              icon="clipboard-pen"
              tone="accent"
            />
            <StatCard
              label="Overdue"
              value={String(q.data.summary.overdue)}
              icon="circle-alert"
              tone={q.data.summary.overdue ? 'danger' : 'brand'}
            />
            <StatCard
              label="Waiting for review"
              value={String(q.data.summary.waiting_review)}
              icon="clock"
              tone="info"
            />
            <StatCard
              label="Approved"
              value={String(q.data.summary.approved)}
              icon="circle-check"
              tone="success"
            />
          </StatGrid>
          {q.data.forms.length === 0 ? (
            <Card flush>
              <EmptyState
                icon="clipboard-list"
                title="No forms"
                detail="When the college asks for information or documents, the form appears here and you get a message."
              />
            </Card>
          ) : (
            <Card title="Your forms" icon="clipboard-list" tone="info" flush>
              <PanelList label="Your forms">
                {q.data.forms.map((item) => {
                  const status = familyFormStatus(item);
                  return (
                    <PanelRow
                      key={item.id}
                      leading={
                        item.due_at ? (
                          <DateTile
                            value={item.due_at}
                            tone={item.is_overdue ? 'danger' : 'accent'}
                          />
                        ) : (
                          <IconTile icon="clipboard-list" tone="neutral" size={48} />
                        )
                      }
                      title={item.title}
                      detail={`${q.data.students.length > 1 ? `${item.student_name} · ` : ''}${dueText(item)}${
                        !item.can_submit && item.closed_reason && item.status === 'pending'
                          ? ` · ${item.closed_reason}`
                          : ''
                      }`}
                      badges={
                        <>
                          <Badge dot {...status} />
                          {item.is_overdue ? <Badge tone="danger" label="Overdue" /> : null}
                          {item.is_late && item.status !== 'pending' ? (
                            <Badge tone="warning" label="Sent late" />
                          ) : null}
                        </>
                      }
                      // File uploads and long answers: forms are filled in on the web.
                      external
                      trailing={<Icon name="external-link" size={16} color={c['ink-faint']} />}
                      onPress={() => openPortal(`/forms/${encodeURIComponent(item.id)}`)}
                    />
                  );
                })}
              </PanelList>
            </Card>
          )}
        </>
      )}
    </Page>
  );
}

/** Opens a fee receipt PDF (families). */
export function ReceiptScreen({ id, no }: { id: string; no?: string }) {
  const open = useQuery({
    queryKey: ['receipt', id],
    queryFn: async () => {
      await openPrivateFile(
        `/fees/payments/${encodeURIComponent(id)}/receipt?format=pdf`,
        `receipt-${no ?? id}.pdf`,
      );
      return true;
    },
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
  });
  const title = `Receipt ${no ?? ''}`.trim();
  return (
    <Page crumbs={[{ label: 'Fees', href: '/fees' }, { label: title }]} title={title}>
      {open.isFetching ? (
        <LoadingCards label="Opening the receipt" count={1} />
      ) : open.error ? (
        <ErrorState
          title="We couldn't open the receipt"
          message={errorMessage(open.error)}
          onRetry={() => void open.refetch()}
        />
      ) : (
        <Card>
          <T variant="muted">{"The receipt opened in your phone's PDF viewer."}</T>
          <Button
            label="Open again"
            icon="file-down"
            variant="secondary"
            size="sm"
            onPress={() => void open.refetch()}
          />
        </Card>
      )}
    </Page>
  );
}
