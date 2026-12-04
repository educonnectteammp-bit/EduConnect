import { useServiceChecks } from '@educonnect/api-client/react';
import { Alert, Badge, Button, Card, CardBody, Spinner } from '@educonnect/ui';
import { BookOpen, CalendarCheck, FileText, Wallet } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '../lib/api';

/** What EduConnect will show families, straight from the approved synopsis scope. */
const areas = [
  { icon: CalendarCheck, title: 'Attendance', text: 'Daily attendance and alerts when it falls too low.' },
  { icon: BookOpen, title: 'Marks and progress', text: 'Exam marks and progress reports when teachers publish them.' },
  { icon: Wallet, title: 'Fees', text: 'Pending fees and reminders before due dates.' },
  { icon: FileText, title: 'Forms and notices', text: 'Pending forms, deadlines and college announcements.' },
];

export function HomePage() {
  const status = useServiceChecks(api);

  return (
    <>
      <section className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          Stay informed about your college journey
        </h1>
        <p className="mt-2 max-w-prose text-ink-muted">
          EduConnect brings attendance, marks, fees and college notices for parents and students
          into one place, with alerts when something needs your attention.
        </p>
        <div className="mt-4 flex items-center gap-2 text-sm text-ink-muted">
          {status.loading ? (
            <>
              <Spinner size="sm" label={null} /> Connecting to EduConnect…
            </>
          ) : status.allOperational ? (
            <Badge tone="success" dot>
              EduConnect is online
            </Badge>
          ) : (
            <Link to="/status" className="hover:underline">
              <Badge tone="warning" dot>
                Some services are unavailable
              </Badge>
            </Link>
          )}
        </div>
      </section>

      {status.health.isError ? (
        <Alert
          tone="danger"
          title="We can't reach EduConnect right now"
          className="mb-6"
          action={
            <Button variant="secondary" size="sm" onClick={status.refresh}>
              Try again
            </Button>
          }
        >
          Check your internet connection. If the problem continues, contact the college office.
        </Alert>
      ) : null}

      <h2 className="mb-3 text-base font-semibold text-ink">What you'll find here</h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        {areas.map(({ icon: Icon, title, text }) => (
          <li key={title}>
            <Card className="h-full">
              <CardBody className="flex gap-4">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-brand-50 text-brand-700">
                  <Icon className="size-5" aria-hidden />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-ink">{title}</h3>
                  <p className="mt-0.5 text-sm text-ink-muted">{text}</p>
                </div>
              </CardBody>
            </Card>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-sm text-ink-muted">
        Sign-in for parents and students opens when your college sends your invitation.
      </p>
    </>
  );
}
