/** Home for an account the college has not approved yet, as on the website: no college data
 * (the API would refuse it), just what is happening, how to reach the college, email
 * verification and (parents) linking a child. */
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import {
  Button,
  Callout,
  Card,
  Cards,
  DescriptionList,
  Field,
  IconTile,
  Page,
  T,
} from '@/components/ui';
import { accountStatusWord } from '@/lib/accountStatus';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage, formatDate } from '@/lib/format';
import { EmailVerificationCard } from '@/screens/emailVerification';
import { LinkChildCard } from '@/screens/links';

const open = (link: string) => void Linking.openURL(link).catch(() => undefined);

export function PendingHome() {
  const { user, welcome, clearWelcome, refreshUser } = useAuth();
  // Show "Account Created Successfully!" once, then forget it.
  const [shown] = useState(welcome);
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    if (welcome) clearWelcome();
  }, [welcome, clearWelcome]);
  if (!user) return null;
  const signup = user.signup;
  const asked = signup?.status === 'needs_info';
  const contact = signup?.college_contact ?? {};
  const college = user.institution?.name ?? 'Your college';
  const reach = [
    ...(contact.phone
      ? [{ label: 'Phone', value: contact.phone, onPress: () => open(`tel:${contact.phone}`) }]
      : []),
    ...(contact.email
      ? [{ label: 'Email', value: contact.email, onPress: () => open(`mailto:${contact.email}`) }]
      : []),
    ...(contact.address ? [{ label: 'Address', value: contact.address }] : []),
    ...(contact.website
      ? [{ label: 'Website', value: contact.website, onPress: () => open(contact.website!) }]
      : []),
  ];
  return (
    <Page
      crumbs={null}
      hero
      leading={<IconTile icon="clock" tone="accent" size={48} />}
      title="Welcome to EduConnect!"
      description="Your account has been created successfully. Your college is reviewing your details."
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void refreshUser()
          .catch(() => undefined)
          .finally(() => setRefreshing(false));
      }}
    >
      {shown ? (
        <Callout
          tone="success"
          title="Account Created Successfully!"
          detail="Welcome to EduConnect!"
        />
      ) : null}
      {asked ? (
        <QuestionFromCollege question={signup?.note ?? ''} />
      ) : (
        <Callout
          title="Waiting for College Approval"
          detail={`${signup?.reply ? 'Thank you for your answer. The college is checking your details again. ' : ''}We'll notify you when your account is approved. Until then you can use Settings and the Inbox.`}
        />
      )}
      <Cards>
        <Card title="Your registration" icon="id-card">
          <DescriptionList
            items={[
              { label: 'Name', value: user.full_name },
              ...(signup ? [{ label: 'Registered on', value: formatDate(signup.created_at) }] : []),
              ...(signup?.enrollment_no
                ? [{ label: 'Admission number', value: signup.enrollment_no }]
                : []),
              { label: 'College', value: college },
              {
                label: 'Account status',
                value: asked ? 'College needs more information' : accountStatusWord(user.status),
                badge: asked ? 'warning' : 'info',
              },
            ]}
          />
        </Card>
        {reach.length ? (
          <Card title="Contact your college" description={college} icon="phone" tone="success">
            <DescriptionList items={reach} />
          </Card>
        ) : null}
        <EmailVerificationCard />
        {user.role === 'PARENT' ? <LinkChildCard /> : null}
      </Cards>
    </Page>
  );
}

/** The college asked for more information: show the question and take the answer. */
function QuestionFromCollege({ question }: { question: string }) {
  const { refreshUser } = useAuth();
  const [answer, setAnswer] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: (message: string) => api().auth.replyToCollege(message),
    onSuccess: () => refreshUser(),
  });
  return (
    <Callout tone="warning" title="The college needs more information">
      <View style={{ gap: 12, marginTop: 4 }}>
        <T variant="muted">{question}</T>
        <Field
          label="Your answer"
          multiline
          maxLength={1000}
          value={answer}
          onChangeText={setAnswer}
          error={problem ?? (send.isError ? errorMessage(send.error) : null)}
        />
        <Button
          label="Send answer"
          busy={send.isPending}
          onPress={() => {
            const text = answer.trim();
            if (!text) {
              setProblem('Write your answer.');
              return;
            }
            setProblem(null);
            send.mutate(text);
          }}
        />
      </View>
    </Callout>
  );
}
