/** Parents and children: the student's code and guardians, a parent's children and the
 * form for one more child (ADR-055). The same cards as on the website. */
import {
  ApiClientError,
  type GuardianRelationship,
  type LinkedGuardian,
} from '@educonnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Platform, Share, View } from 'react-native';
import {
  Avatar,
  Badge,
  Button,
  Callout,
  Card,
  ConfirmDialog,
  Divider,
  ErrorState,
  Field,
  PanelEmpty,
  PanelList,
  PanelRow,
  Row,
  SelectField,
  Skeleton,
  T,
  TextLink,
  wash,
  useToast,
  type Tone,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage, formatDate, formatDateTime, sentence } from '@/lib/format';
import { divisionLabel } from '@/lib/labels';
import { openPortal } from '@/lib/portal';
import { RELATIONSHIPS } from '@/lib/signupForm';
import { useTheme } from '@/lib/theme';

const CODE = /^[1-9][0-9]{5}$/;
const GUARDIANS = ['me', 'guardians'] as const;
const LINK_CODE = ['me', 'link-code'] as const;
const REQUESTS = ['me', 'link-requests'] as const;

// ------------------------------------------------------------------ student

export function LinkCodeCard() {
  const { c, radius } = useTheme();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const code = useQuery({
    queryKey: LINK_CODE,
    queryFn: ({ signal }) => api().linkCode.get(signal),
  });
  const regenerate = useMutation({
    mutationFn: () => api().linkCode.regenerate(),
    onSuccess: (data) => queryClient.setQueryData(LINK_CODE, data),
    onSettled: () => setConfirming(false),
  });
  const data = code.data;
  const live = data?.status === 'active' ? data.code : null;
  return (
    <Card
      icon="users-round"
      tone="accent"
      title="Parent / Guardian Access"
      description="Give your code to a parent or guardian so they can link their EduConnect account to yours. The college approves every link."
    >
      {code.isPending ? (
        <Skeleton height={96} />
      ) : code.isError || !data ? (
        <ErrorState message={errorMessage(code.error)} onRetry={() => void code.refetch()} />
      ) : (
        <View style={{ gap: 16 }}>
          {live ? (
            <View
              style={[
                { gap: 12, padding: 20, borderRadius: radius.tile },
                wash(c.accent.soft, c.accent.soft, c.brand[50]),
              ]}
            >
              <T
                accessibilityLabel={`Your code is ${live.split('').join(' ')}`}
                maxFontSizeMultiplier={1.2}
                style={{
                  fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
                  fontSize: 30,
                  lineHeight: 36,
                  fontWeight: '600',
                  letterSpacing: 9,
                }}
              >
                {live}
              </T>
              <Row style={{ gap: 8 }}>
                <Badge dot tone="success" label="Active" />
                <T variant="muted" style={{ flexShrink: 1 }}>
                  Works until {formatDateTime(data.expires_at)}.
                </T>
              </Row>
            </View>
          ) : (
            <Callout
              tone="warning"
              title="Your code has expired"
              detail={`Make a new code to link a parent or guardian. Codes work for ${data.valid_hours} hours.`}
            />
          )}
          <T variant="muted">
            {`${data.linked_guardians} of ${data.max_guardians} guardians linked. A new code stops the old one at once. You can make ${data.generations_left} more today.`}
          </T>
          {regenerate.isError ? (
            <Callout tone="danger" detail={errorMessage(regenerate.error)} />
          ) : null}
          <Row style={{ gap: 8 }}>
            {live ? (
              <Button
                label="Share code"
                variant="secondary"
                icon="share-2"
                accessibilityHint="Copy it or send it to a parent"
                onPress={() =>
                  void Share.share({ message: `My EduConnect parent link code is ${live}` })
                }
              />
            ) : null}
            <Button
              label="Generate new code"
              variant={live ? 'ghost' : 'primary'}
              busy={!live && regenerate.isPending}
              disabled={data.generations_left === 0}
              accessibilityHint="Your current code stops working"
              onPress={() => (live ? setConfirming(true) : regenerate.mutate())}
            />
          </Row>
        </View>
      )}
      <GuardianList />
      <ConfirmDialog
        open={confirming}
        title="Make a new code?"
        detail="Your current code will stop working. Links that are already approved stay in place."
        confirmLabel="Generate new code"
        tone="primary"
        busy={regenerate.isPending}
        onConfirm={() => regenerate.mutate()}
        onCancel={() => setConfirming(false)}
      />
    </Card>
  );
}

const REMOVAL_LABEL: Record<string, string> = {
  pending: 'Waiting for the college',
  approved: 'Removed',
  rejected: 'Not removed',
  cancelled: 'Withdrawn',
};

/** Who is linked; ask the college to remove one (S-70). */
function GuardianList() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [removing, setRemoving] = useState<LinkedGuardian | null>(null);
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const mine = useQuery({
    queryKey: GUARDIANS,
    queryFn: ({ signal }) => api().guardians.mine(signal),
  });
  const request = useMutation({
    mutationFn: () => api().guardians.requestRemoval(removing!.parent_id, reason),
    onSuccess: (data) => {
      queryClient.setQueryData(GUARDIANS, data);
      setRemoving(null);
      setReason('');
      toast('Request sent. The college office will decide.');
    },
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => api().guardians.withdrawRemoval(id),
    onSuccess: (data) => queryClient.setQueryData(GUARDIANS, data),
    onError: (e) => toast(errorMessage(e), 'danger'),
  });
  const history = (mine.data?.removal_requests ?? []).filter((r) => r.status !== 'pending');
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      <Divider />
      <T variant="strong" accessibilityRole="header" style={{ marginTop: 12 }}>
        Linked guardians
      </T>
      {mine.isPending ? (
        <Skeleton height={44} />
      ) : mine.isError ? (
        <ErrorState message={errorMessage(mine.error)} onRetry={() => void mine.refetch()} />
      ) : mine.data.guardians.length === 0 ? (
        <T variant="muted">No guardian is linked to you yet.</T>
      ) : (
        mine.data.guardians.map((g, i) => (
          <View key={g.parent_id} style={{ gap: 8 }}>
            {i ? <Divider /> : null}
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 }}
            >
              <Avatar name={g.name} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <T variant="label">
                  {g.name} <T variant="muted">({sentence(g.relationship)})</T>
                </T>
                <T variant="small">
                  {`Linked ${formatDate(g.linked_at)}${g.is_primary ? ' · Main contact' : ''}${
                    g.has_login ? '' : ' · No EduConnect account'
                  }`}
                </T>
              </View>
            </View>
            <Row style={{ gap: 8 }}>
              {g.removal_request_id ? (
                <>
                  <Badge tone="warning" label="Removal asked" />
                  <Button
                    label="Withdraw"
                    size="sm"
                    variant="ghost"
                    busy={withdraw.isPending && withdraw.variables === g.removal_request_id}
                    onPress={() => withdraw.mutate(g.removal_request_id!)}
                  />
                </>
              ) : (
                <Button
                  label="Ask to remove"
                  accessibilityLabel={`Ask to remove ${g.name}`}
                  size="sm"
                  variant="ghost"
                  onPress={() => setRemoving(g)}
                />
              )}
            </Row>
          </View>
        ))
      )}
      {history.map((r) => (
        <T key={r.id} variant="small">
          {`Removal of ${r.name}: ${REMOVAL_LABEL[r.status] ?? r.status}${
            r.decision_note ? ` (${r.decision_note})` : ''
          }`}
        </T>
      ))}
      <ConfirmDialog
        open={removing !== null}
        title={`Ask the college to remove ${removing?.name ?? ''}?`}
        detail="The college office checks every request. Until they decide, this guardian stays linked."
        confirmLabel="Send request"
        tone="primary"
        busy={request.isPending}
        onConfirm={() => (reason.trim() ? request.mutate() : setMissing(true))}
        onCancel={() => {
          setRemoving(null);
          setMissing(false);
          request.reset();
        }}
      >
        <Field
          label="Why should they be removed?"
          value={reason}
          onChangeText={(text) => {
            setReason(text);
            setMissing(false);
          }}
          multiline
          maxLength={500}
          error={
            missing ? 'Tell the college why.' : request.isError ? errorMessage(request.error) : null
          }
        />
      </ConfirmDialog>
    </View>
  );
}

// ------------------------------------------------------------------ parent

const LINK_TONE: Record<string, Tone> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
};
const LINK_LABEL: Record<string, string> = {
  pending: 'Waiting for the college',
  approved: 'Linked',
  rejected: 'Not approved',
  withdrawn: 'Withdrawn',
};

/** A child's name and class are shown only once the college has approved the link. */
export function LinkChildCard() {
  return (
    <>
      <ChildrenCard />
      <AddChildCard />
    </>
  );
}

function ChildrenCard() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  // An account that is still waiting has no children yet, and the server would refuse.
  const approved = Boolean(user && !user.limited);
  const linked = useQuery({
    queryKey: ['portal', 'students'],
    queryFn: ({ signal }) => api().portal.students(signal),
    enabled: approved,
  });
  const requests = useQuery({
    queryKey: REQUESTS,
    queryFn: ({ signal }) => api().linkRequests.mine(signal),
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => api().linkRequests.withdraw(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: REQUESTS }),
    onError: (e) => toast(errorMessage(e), 'danger'),
  });
  const children = linked.data ?? [];
  const asked = requests.data ?? [];
  const failure = linked.error ?? requests.error;
  return (
    <Card
      icon="users-round"
      title="Your children"
      description="You see attendance, results and fees only for children the college has linked to you."
      flush
    >
      {requests.isPending || (approved && linked.isPending) ? (
        <View style={{ paddingHorizontal: 20, paddingBottom: 20 }}>
          <Skeleton height={44} />
        </View>
      ) : (
        <>
          {children.length ? (
            <PanelList label="Your children">
              {children.map((child) => (
                <PanelRow
                  key={child.id}
                  leading={<Avatar name={child.full_name} />}
                  title={child.full_name}
                  detail={[
                    child.division_name
                      ? `Semester ${child.semester_number}, ${divisionLabel(child.division_name)}`
                      : child.course_name,
                    `Enrollment no. ${child.enrollment_no}`,
                  ].join(' · ')}
                  trailing={<Badge dot tone="success" label="Linked" />}
                  external
                  onPress={() => openPortal(`/students/${child.id}`)}
                />
              ))}
            </PanelList>
          ) : linked.isError ? null : (
            <PanelEmpty>
              {asked.length
                ? 'No child is linked yet.'
                : 'No child is linked yet. Send a request with the form.'}
            </PanelEmpty>
          )}
          {failure ? (
            <View style={{ paddingHorizontal: 20, paddingBottom: 20 }}>
              <Callout tone="danger" detail={errorMessage(failure)} />
            </View>
          ) : null}
          {asked.length ? (
            <>
              <Divider />
              <T
                variant="strong"
                accessibilityRole="header"
                style={{ paddingHorizontal: 20, paddingTop: 16 }}
              >
                Your requests
              </T>
              <PanelList label="Your requests">
                {asked.map((r) => (
                  <View key={r.id} style={{ gap: 8, paddingHorizontal: 20, paddingVertical: 12 }}>
                    <View>
                      <T variant="label">
                        {r.student_name ??
                          (r.status === 'pending'
                            ? 'Student (shown once approved)'
                            : 'Student (name not shown)')}
                      </T>
                      <T variant="small" style={{ marginTop: 2 }}>
                        {`As ${sentence(r.relationship).toLowerCase()} · sent ${formatDate(r.created_at)}${
                          r.reviewed_at && r.status !== 'withdrawn'
                            ? ` · decided ${formatDate(r.reviewed_at)}`
                            : ''
                        }`}
                      </T>
                      {r.review_note ? (
                        <T variant="muted" style={{ marginTop: 4 }}>
                          <T variant="label">College:</T> {r.review_note}
                        </T>
                      ) : null}
                    </View>
                    <Row style={{ gap: 8 }}>
                      <Badge
                        dot
                        tone={LINK_TONE[r.status] ?? 'neutral'}
                        label={LINK_LABEL[r.status] ?? r.status}
                      />
                      {r.status === 'pending' ? (
                        <Button
                          label="Withdraw"
                          size="sm"
                          variant="ghost"
                          busy={withdraw.isPending && withdraw.variables === r.id}
                          onPress={() => withdraw.mutate(r.id)}
                        />
                      ) : null}
                    </Row>
                  </View>
                ))}
              </PanelList>
            </>
          ) : null}
        </>
      )}
    </Card>
  );
}

/** The form: by admission number or the child's own code. The college approves the link. */
function AddChildCard() {
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<'admission_no' | 'code'>('admission_no');
  const [code, setCode] = useState('');
  const [relationship, setRelationship] = useState<GuardianRelationship | ''>('');
  const [submitted, setSubmitted] = useState(false);
  const submit = useMutation({
    mutationFn: (as: GuardianRelationship) =>
      api().linkRequests.submit(method === 'code' ? code : { admission_no: code.trim() }, as),
    onSuccess: () => {
      setCode('');
      setRelationship('');
      setSubmitted(false);
      void queryClient.invalidateQueries({ queryKey: REQUESTS });
    },
  });
  const problem =
    method === 'code'
      ? CODE.test(code)
        ? null
        : 'Enter the 6-digit code.'
      : code.trim()
        ? null
        : 'Enter the admission number.';
  const fields = submit.error instanceof ApiClientError ? submit.error.fieldErrors : {};
  const fieldError = (fields.code ?? fields.admission_no)?.join(' ');
  return (
    <Card
      icon="user-plus"
      tone="accent"
      title="Add a child"
      description="Use the admission number from your child's college ID card, or the 6-digit code in your child's EduConnect settings. The college checks each link."
    >
      <View style={{ gap: 16 }}>
        {submit.isSuccess ? (
          <Callout
            tone="success"
            detail="Request sent. You will be told when the college decides."
          />
        ) : null}
        {submit.error && !fieldError ? (
          <Callout tone="danger" detail={errorMessage(submit.error)} />
        ) : null}
        <Field
          label={method === 'code' ? "Child's 6-digit code" : 'Admission number'}
          labelAction={
            <TextLink
              tight
              label={method === 'code' ? 'Use admission number' : 'Use 6-digit code'}
              onPress={() => {
                setMethod(method === 'code' ? 'admission_no' : 'code');
                setCode('');
                submit.reset();
              }}
            />
          }
          value={code}
          onChangeText={(v) => {
            setCode(method === 'code' ? v.replace(/\D/g, '').slice(0, 6) : v);
            if (submit.error || submit.isSuccess) submit.reset();
          }}
          keyboardType={method === 'code' ? 'number-pad' : 'default'}
          autoCapitalize="characters"
          maxLength={50}
          error={fieldError ?? (submitted ? problem : null)}
        />
        <SelectField<GuardianRelationship>
          label="You are the child's"
          placeholder="Choose one"
          value={relationship}
          onChange={setRelationship}
          options={RELATIONSHIPS}
          error={submitted && !relationship ? 'Choose how you are related.' : null}
        />
        <Button
          label="Send request"
          busy={submit.isPending}
          onPress={() => {
            setSubmitted(true);
            if (!problem && relationship) submit.mutate(relationship);
          }}
        />
      </View>
    </Card>
  );
}
