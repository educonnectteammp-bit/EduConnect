import { useAuth } from '@educonnect/api-client/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DescriptionList,
  TextAreaField,
  type DescriptionItem,
} from '@educonnect/ui';
import { useMutation } from '@tanstack/react-query';
import { Clock } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { accountStatusWord } from './accountState';
import { EmailVerificationCard, WelcomeBanner } from './EmailVerification';
import { errorMessage, formatDate } from './format';
import { LinkChildCard } from './LinkCards';

/**
 * Home for an account the college has not approved yet (spec S-11): a friendly welcome,
 * the person's details, how to reach the college, the college's question if it asked
 * one, email verification and (parents) asking to link a child. No college data is
 * shown; the API would refuse it anyway.
 */
export function PendingHome() {
  const { user } = useAuth();
  if (!user) return null;
  const signup = user.signup;
  const asked = signup?.status === 'needs_info';
  const college = user.institution?.name ?? 'Your college';
  const contact = signup?.college_contact ?? {};

  const details: DescriptionItem[] = [
    { label: 'Name', value: user.full_name },
    ...(signup ? [{ label: 'Registered on', value: formatDate(signup.created_at) }] : []),
    ...(signup?.enrollment_no ? [{ label: 'Admission number', value: signup.enrollment_no }] : []),
    { label: 'College', value: college },
    {
      label: 'Account status',
      value: (
        <Badge tone={asked ? 'warning' : 'info'}>
          {asked ? 'College needs more information' : accountStatusWord(user.status)}
        </Badge>
      ),
    },
  ];
  const reach: DescriptionItem[] = [
    ...(contact.phone
      ? [{ label: 'Phone', value: <a href={`tel:${contact.phone}`}>{contact.phone}</a> }]
      : []),
    ...(contact.email
      ? [{ label: 'Email', value: <a href={`mailto:${contact.email}`}>{contact.email}</a> }]
      : []),
    ...(contact.address ? [{ label: 'Address', value: contact.address }] : []),
    ...(contact.website
      ? [
          {
            label: 'Website',
            value: (
              <a href={contact.website} target="_blank" rel="noreferrer">
                {contact.website}
              </a>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <WelcomeBanner />
      <Card>
        <CardBody className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <Clock aria-hidden className="mt-1 size-6 shrink-0 text-primary" />
            <div>
              <h1 className="text-xl font-semibold text-ink">Welcome to EduConnect!</h1>
              <p className="mt-1 text-sm text-ink-muted">
                Your account has been created successfully. Your college is reviewing your details.
              </p>
            </div>
          </div>
          {asked ? (
            <QuestionFromCollege question={signup?.note ?? ''} />
          ) : (
            <Alert tone="info" title="Waiting for College Approval">
              {signup?.reply
                ? 'Thank you for your answer. The college is checking your details again. '
                : ''}
              We&apos;ll notify you when your account is approved. Until then you can use Settings
              and the Inbox.
            </Alert>
          )}
          <DescriptionList items={details} />
        </CardBody>
      </Card>
      {reach.length ? (
        <Card>
          <CardHeader title="Contact your college" description={college} />
          <CardBody>
            <DescriptionList items={reach} />
          </CardBody>
        </Card>
      ) : null}
      <EmailVerificationCard />
      {user.role === 'PARENT' ? <LinkChildCard /> : null}
    </div>
  );
}

/** The college asked for more information: show the question and take the answer. */
function QuestionFromCollege({ question }: { question: string }) {
  const { api, reload } = useAuth();
  const [answer, setAnswer] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: (message: string) => api.auth.replyToCollege(message),
    onSuccess: () => reload(),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const text = answer.trim();
    if (!text) {
      setProblem('Write your answer.');
      return;
    }
    setProblem(null);
    send.mutate(text);
  }

  return (
    <Alert tone="warning" title="The college needs more information">
      <p className="mb-3">{question}</p>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-3">
        <TextAreaField
          label="Your answer"
          rows={3}
          maxLength={1000}
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          error={problem}
        />
        {send.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(send.error)}
          </p>
        ) : null}
        <div>
          <Button type="submit" loading={send.isPending}>
            Send answer
          </Button>
        </div>
      </form>
    </Alert>
  );
}
