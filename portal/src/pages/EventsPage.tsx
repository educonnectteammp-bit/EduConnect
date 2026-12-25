import { STRINGS } from '@educonnect/api-client';
import { eventWhen, noticeKeys } from '@educonnect/screens';
import {
  Badge,
  Button,
  buttonStyles,
  Card,
  ChoicePills,
  ContentSkeleton,
  DateTile,
  EmptyState,
  SelectField,
  TextField,
} from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarClock,
  CalendarDays,
  ClipboardPen,
  MapPin,
  Paperclip,
  Search,
  UserRound,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { LoadError, PortalHeader } from '../components/PortalHeader';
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
      <PortalHeader crumbs={[{ label: t.title }]} title={t.title} description={t.description} />
      <ChoicePills
        label="Show"
        className="mb-4"
        value={past ? 'past' : 'upcoming'}
        onChange={(v) => setPast(v === 'past')}
        options={[
          { value: 'upcoming', label: t.upcoming },
          { value: 'past', label: t.past },
        ]}
      />
      <form
        role="search"
        className="mb-6 grid gap-3 rounded-card border border-line/70 bg-surface p-4 shadow-card sm:grid-cols-[1fr_14rem_auto] sm:items-end sm:p-5"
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
        <Button
          type="submit"
          variant="secondary"
          leadingIcon={<Search className="size-4" aria-hidden />}
        >
          Search
        </Button>
      </form>

      {events.isPending ? (
        <ContentSkeleton label="Loading events" />
      ) : events.isError ? (
        <LoadError
          title="We couldn't load the events"
          error={events.error}
          retry={() => void events.refetch()}
        />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<CalendarDays className="size-5" aria-hidden />}
            title={q || category ? t.noMatch : past ? t.noPast : t.noUpcoming}
          />
        </Card>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 fresh:stagger" aria-label={t.title}>
          {items.map((e) => (
            <li key={e.id}>
              <Card className="flex h-full flex-col p-5">
                <div className="flex gap-4">
                  <DateTile value={e.event_starts_at} tone={past ? 'accent' : 'brand'} />
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[1.0625rem] leading-snug font-semibold break-words text-ink">
                      <Link to={`/events/${e.id}`} className="hover:underline">
                        {e.title}
                      </Link>
                    </h2>
                    <p className="mt-1.5 flex flex-wrap gap-1.5 empty:hidden">
                      {!e.is_read ? <Badge tone="info">New</Badge> : null}
                      {e.priority !== 'normal' ? (
                        <Badge tone={e.priority === 'urgent' ? 'danger' : 'warning'}>
                          {e.priority === 'urgent' ? 'Urgent' : 'Important'}
                        </Badge>
                      ) : null}
                      {e.category && t.categories[e.category] ? (
                        <Badge tone="neutral">{t.categories[e.category]}</Badge>
                      ) : null}
                    </p>
                  </div>
                </div>
                <ul className="mt-4 space-y-2 text-sm text-ink-muted [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&>li]:flex [&>li]:gap-2">
                  <li className="font-medium text-ink">
                    <CalendarClock className="text-brand-700" aria-hidden />
                    {eventWhen(e.event_starts_at, e.event_ends_at)}
                  </li>
                  {e.event_venue ? (
                    <li>
                      <MapPin aria-hidden />
                      <span>
                        {t.venue}: {e.event_venue}
                      </span>
                    </li>
                  ) : null}
                  {e.event_organizer ? (
                    <li>
                      <UserRound aria-hidden />
                      <span>
                        {t.organizer}: {e.event_organizer}
                      </span>
                    </li>
                  ) : null}
                  {e.event_registration ? (
                    <li>
                      <ClipboardPen aria-hidden />
                      <span>
                        {t.registration}: {e.event_registration}
                      </span>
                    </li>
                  ) : null}
                </ul>
                {e.summary ? (
                  <p className="mt-3 line-clamp-3 text-sm text-ink-muted">{e.summary}</p>
                ) : null}
                <div className="mt-auto flex flex-wrap items-center gap-3 pt-4">
                  <Link
                    to={`/events/${e.id}`}
                    aria-label={`${t.details}: ${e.title}`}
                    className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                  >
                    {t.details}
                  </Link>
                  {e.attachment_count ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
                      <Paperclip className="size-3.5" aria-hidden />
                      {t.attachments(e.attachment_count)}
                    </span>
                  ) : null}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
