import { STRINGS } from '@educonnect/api-client';
import { errorMessage, eventWhen, noticeKeys } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  ContentSkeleton,
  cx,
  EmptyState,
  PageHeader,
  SelectField,
  TextField,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, MapPin, Paperclip, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';

/**
 * College events (S-44..S-46): upcoming or past, with search and a category filter.
 * Only events addressed to this person, published and not expired, come back.
 */
export function EventsPage() {
  const t = STRINGS.events;
  const [past, setPast] = useState(false);
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const filters = { q, category };
  const events = useQuery({
    queryKey: noticeKeys.events(past, filters),
    queryFn: ({ signal }) =>
      api.announcements.events(
        { past, q: q || undefined, category: category || undefined },
        signal,
      ),
    placeholderData: (previous) => previous,
  });
  const now = Date.now();
  // "Past" asks the server for every event; show only those that have ended.
  const items = (events.data ?? []).filter((e) => {
    if (!past) return true;
    return new Date(e.event_ends_at ?? e.event_starts_at).getTime() < now;
  });

  return (
    <>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: t.title }]} />
      <PageHeader title={t.title} description={t.description} />
      <div role="radiogroup" aria-label="Show" className="mb-4 flex gap-2">
        {[
          { value: false, label: t.upcoming },
          { value: true, label: t.past },
        ].map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={past === o.value}
            onClick={() => setPast(o.value)}
            className={cx(
              'h-9 rounded-full border px-3 text-sm font-medium',
              past === o.value
                ? 'border-brand-600 bg-brand-50 text-brand-800'
                : 'border-line text-ink-muted hover:text-ink',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <form
        role="search"
        className="mb-4 grid gap-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(typed.trim());
        }}
      >
        <TextField
          label={t.search}
          type="search"
          value={typed}
          maxLength={100}
          onChange={(e) => {
            setTyped(e.target.value);
            if (!e.target.value) setQ('');
          }}
        />
        <SelectField
          label={t.category}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          options={[
            { value: '', label: t.allCategories },
            ...Object.entries(t.categories).map(([value, label]) => ({ value, label })),
          ]}
        />
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>

      {events.isPending ? (
        <ContentSkeleton label="Loading events" />
      ) : events.isError ? (
        <Alert
          tone="danger"
          title="We couldn't load the events"
          action={
            <Button variant="secondary" size="sm" onClick={() => void events.refetch()}>
              Try again
            </Button>
          }
        >
          {errorMessage(events.error)}
        </Alert>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<CalendarDays className="size-5" aria-hidden />}
            title={q || category ? t.noMatch : past ? t.noPast : t.noUpcoming}
          />
        </Card>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2" aria-label={t.title}>
          {items.map((e) => (
            <li key={e.id}>
              <Card className="h-full p-4 sm:p-5">
                <p className="flex flex-wrap items-center gap-2">
                  <Link
                    to={`/events/${e.id}`}
                    className={cx(
                      'text-base text-brand-700 hover:underline',
                      !e.is_read && 'font-semibold',
                    )}
                  >
                    {e.title}
                  </Link>
                  {e.priority !== 'normal' ? (
                    <Badge tone={e.priority === 'urgent' ? 'danger' : 'warning'}>
                      {e.priority === 'urgent' ? 'Urgent' : 'Important'}
                    </Badge>
                  ) : null}
                  {e.category && t.categories[e.category] ? (
                    <Badge tone="neutral">{t.categories[e.category]}</Badge>
                  ) : null}
                </p>
                <p className="mt-2 inline-flex items-center gap-2 text-sm text-ink">
                  <CalendarDays className="size-4 text-brand-700" aria-hidden />
                  {eventWhen(e.event_starts_at, e.event_ends_at)}
                </p>
                {e.event_venue ? (
                  <p className="mt-1 flex items-center gap-2 text-sm text-ink-muted">
                    <MapPin className="size-4" aria-hidden />
                    {t.venue}: {e.event_venue}
                  </p>
                ) : null}
                {e.event_organizer ? (
                  <p className="mt-1 flex items-center gap-2 text-sm text-ink-muted">
                    <UserRound className="size-4" aria-hidden />
                    {t.organizer}: {e.event_organizer}
                  </p>
                ) : null}
                {e.summary ? (
                  <p className="mt-2 line-clamp-3 text-sm text-ink-muted">{e.summary}</p>
                ) : null}
                {e.event_registration ? (
                  <p className="mt-2 text-sm text-ink">
                    <span className="font-medium">{t.registration}:</span> {e.event_registration}
                  </p>
                ) : null}
                <p className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                  <Link
                    to={`/events/${e.id}`}
                    className="font-medium text-brand-700 hover:underline"
                  >
                    {t.details}
                  </Link>
                  {e.attachment_count ? (
                    <span className="inline-flex items-center gap-1 text-xs text-ink-faint">
                      <Paperclip className="size-3" aria-hidden />
                      {t.attachments(e.attachment_count)}
                    </span>
                  ) : null}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
