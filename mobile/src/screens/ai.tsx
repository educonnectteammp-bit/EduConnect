/**
 * EduConnect AI on the phone (S-96): the same assistant as the web page (S-82..S-90),
 * for students, under More. Answers come from the backend only; nothing about the
 * conversation is kept on the phone.
 */
import {
  STRINGS,
  type AiConversation,
  type AiFeedback,
  type AiMessage,
  type AiSource,
} from '@educonnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Pressable, Share, View } from 'react-native';
import { shadows } from '@educonnect/ui/tokens';
import { Icon } from '@/components/Icon';
import {
  Badge,
  Button,
  Callout,
  Card,
  Cards,
  ConfirmDialog,
  ErrorState,
  Field,
  IconButton,
  IconTile,
  LoadingCards,
  Page,
  Skeleton,
  T,
  alpha,
  toneColors,
  useToast,
  wash,
} from '@/components/ui';
import { api } from '@/lib/api';
import { errorMessage, formatDateTime } from '@/lib/format';
import { appRouteFor } from '@/lib/links';
import { openPortal } from '@/lib/portal';
import { useTheme } from '@/lib/theme';

const t = STRINGS.ai;
const MAX_QUESTION = 1000;
const aiKey = ['ai'] as const;
const conversationsKey = [...aiKey, 'conversations'] as const;
const statusKey = [...aiKey, 'status'] as const;
const conversationKey = (id: string | null) => [...aiKey, 'conversation', id] as const;

/** Where a source opens: the app's own screen, else the web portal (documents, office). */
function openSource(link: string) {
  const route = appRouteFor(link);
  if (route) router.push(route as Href);
  else openPortal(link);
}

function Sources({ sources }: { sources: AiSource[] }) {
  const { c } = useTheme();
  const info = toneColors(c, 'brand');
  if (!sources.length) return null;
  return (
    <View style={{ gap: 6, marginTop: 12 }}>
      <T variant="small" style={{ fontWeight: '600' }}>
        {t.sources}
      </T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {sources.map((source) => {
          const link = source.link;
          const chip = {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            maxWidth: '100%',
            minHeight: 32,
            borderRadius: 16,
            paddingHorizontal: 12,
            paddingVertical: 4,
            backgroundColor: link ? info.bg : c.subtle,
          } as const;
          return link ? (
            <Pressable
              key={`${source.kind}-${source.title}-${link}`}
              accessibilityRole="link"
              accessibilityLabel={`${t.sources}: ${source.title}`}
              hitSlop={6}
              onPress={() => openSource(link)}
              style={({ pressed }) => [chip, { opacity: pressed ? 0.7 : 1 }]}
            >
              <Icon name="link-2" size={14} color={info.fg} />
              <T variant="small" color={info.fg} style={{ fontWeight: '500', flexShrink: 1 }}>
                {source.title}
              </T>
            </Pressable>
          ) : (
            <View key={`${source.kind}-${source.title}`} style={chip}>
              <Icon name="file-text" size={14} color={c['ink-muted']} />
              <T variant="small" style={{ flexShrink: 1 }}>
                {`${source.title} (college document)`}
              </T>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/** A message: the student's on the right in lavender, the assistant's on the left. */
function Bubble({ role, children }: { role: 'user' | 'assistant'; children: ReactNode }) {
  const { c, radius } = useTheme();
  const own = role === 'user';
  return (
    <View
      style={{
        alignSelf: own ? 'flex-end' : 'flex-start',
        maxWidth: own ? '85%' : '92%',
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: radius.card,
        ...(own
          ? { borderBottomRightRadius: 6, backgroundColor: c['brand-solid'] }
          : {
              borderTopLeftRadius: 6,
              borderWidth: 1,
              borderColor: alpha(c.line, 0.7),
              backgroundColor: c.surface,
              boxShadow: shadows.card,
            }),
      }}
    >
      {children}
    </View>
  );
}

function Question({ text }: { text: string }) {
  return (
    <Bubble role="user">
      <T color="#ffffff" selectable style={{ lineHeight: 24 }}>
        {text}
      </T>
    </Bubble>
  );
}

function Answer({
  message,
  onFeedback,
}: {
  message: AiMessage;
  onFeedback: (value: AiFeedback | null) => void;
}) {
  const { c, radius } = useTheme();
  const tool = (value: AiFeedback, label: string, icon: 'thumbs-up' | 'thumbs-down') => {
    const on = message.feedback === value;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: on }}
        onPress={() => onFeedback(on ? null : value)}
        style={{
          width: 44,
          height: 44,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: radius.control,
          backgroundColor: on ? c.subtle : 'transparent',
        }}
      >
        <Icon
          name={icon}
          size={16}
          color={!on ? c['ink-muted'] : value === 'helpful' ? c.success : c.danger}
        />
      </Pressable>
    );
  };
  return (
    <Bubble role="assistant">
      {/* Long-press selects the text, so it can be copied with Android's own menu. */}
      <T selectable style={{ lineHeight: 24 }}>
        {message.content}
      </T>
      <Sources sources={message.sources} />
      <View style={{ flexDirection: 'row', gap: 4, marginTop: 8, marginLeft: -12 }}>
        <IconButton
          icon="share-2"
          label="Share or copy answer"
          onPress={() => void Share.share({ message: message.content })}
        />
        {tool('helpful', t.helpful, 'thumbs-up')}
        {tool('unhelpful', t.unhelpful, 'thumbs-down')}
      </View>
    </Bubble>
  );
}

/** Three dots that jump one after the other while the answer is written. */
function TypingDots() {
  const { c, reduceMotion } = useTheme();
  const [clock] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduceMotion) return;
    const loop = Animated.loop(
      Animated.timing(clock, { toValue: 1, duration: 1000, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [clock, reduceMotion]);
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      {[0, 0.15, 0.3].map((start) => (
        <Animated.View
          key={start}
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: c.brand[500],
            transform: [
              {
                translateY: clock.interpolate({
                  inputRange: [0, start + 0.01, start + 0.2, start + 0.45, 1],
                  outputRange: [0, 0, -4, 0, 0],
                }),
              },
            ],
          }}
        />
      ))}
    </View>
  );
}

export function AiScreen() {
  const { c, radius } = useTheme();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [confirmClear, setConfirmClear] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ question: string; message: string } | null>(null);

  const status = useQuery({
    queryKey: statusKey,
    queryFn: ({ signal }) => api().ai.status(signal),
  });
  const conversations = useQuery({
    queryKey: conversationsKey,
    queryFn: ({ signal }) => api().ai.conversations(signal),
  });
  const conversation = useQuery({
    queryKey: conversationKey(activeId),
    queryFn: ({ signal }) => api().ai.conversation(activeId as string, signal),
    enabled: Boolean(activeId),
  });
  const messages = activeId ? (conversation.data?.messages ?? []) : [];

  const send = useMutation({
    mutationFn: (question: string) => api().ai.chat(question, activeId ?? undefined),
    onMutate: (question) => {
      setPending(question);
      setFailed(null);
    },
    onSuccess: (reply) => {
      setPending(null);
      setDraft('');
      queryClient.setQueryData<AiConversation>(conversationKey(reply.conversation_id), {
        id: reply.conversation_id,
        title: reply.conversation_title,
        created_at: reply.question.created_at,
        updated_at: reply.message.created_at,
        messages: [
          ...(activeId === reply.conversation_id ? messages : []),
          reply.question,
          reply.message,
        ],
      });
      setActiveId(reply.conversation_id);
      void queryClient.invalidateQueries({ queryKey: conversationsKey });
      void queryClient.invalidateQueries({ queryKey: statusKey });
    },
    onError: (error, question) => {
      setPending(null);
      setFailed({ question, message: errorMessage(error) });
    },
  });

  const feedback = useMutation({
    mutationFn: ({ id, value }: { id: string; value: AiFeedback | null }) =>
      api().ai.feedback(id, value),
    onSuccess: (result) => {
      queryClient.setQueryData<AiConversation>(
        conversationKey(activeId),
        (old) =>
          old && {
            ...old,
            messages: old.messages.map((m) =>
              m.id === result.id ? { ...m, feedback: result.feedback } : m,
            ),
          },
      );
    },
    onError: (error) => toast(errorMessage(error), 'danger'),
  });

  const clear = useMutation({
    mutationFn: (id: string) => api().ai.deleteConversation(id),
    onSuccess: () => {
      setConfirmClear(false);
      setActiveId(null);
      setFailed(null);
      void queryClient.invalidateQueries({ queryKey: conversationsKey });
      toast(t.cleared);
    },
    onError: (error) => toast(errorMessage(error), 'danger'),
  });

  const available = status.data?.available ?? false;
  const ask = (question: string) => {
    const text = question.trim();
    if (!text || send.isPending || !available) return;
    send.mutate(text.slice(0, MAX_QUESTION));
  };
  const startNew = () => {
    setActiveId(null);
    setFailed(null);
    setDraft('');
  };

  return (
    <Page
      crumbs={[{ label: t.title }]}
      title={t.title}
      description={t.subtitle}
      actions={
        <>
          <Button
            label={t.newConversation}
            variant="secondary"
            icon="message-square-plus"
            onPress={startNew}
          />
          {activeId ? (
            <Button
              label={t.clearConversation}
              variant="secondary"
              icon="trash-2"
              onPress={() => setConfirmClear(true)}
            />
          ) : null}
        </>
      }
      refreshing={status.isRefetching}
      onRefresh={() => {
        void status.refetch();
        void conversations.refetch();
      }}
    >
      {status.isPending ? <LoadingCards label="Loading EduConnect AI" count={1} /> : null}
      {status.data && !status.data.enabled ? (
        <Callout
          title={t.disabled}
          detail="Ask your college office if you would like it turned on."
        />
      ) : null}
      {status.data?.enabled && !status.data.configured ? (
        <Callout tone="warning" title={t.unavailable} />
      ) : null}
      {status.error ? (
        <ErrorState
          title="EduConnect AI could not be loaded"
          message={errorMessage(status.error)}
          onRetry={() => void status.refetch()}
        />
      ) : null}

      <Cards>
        <Card flush style={{ overflow: 'hidden' }}>
          <View
            style={[
              {
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingHorizontal: 16,
                paddingVertical: 14,
                borderBottomWidth: 1,
                borderBottomColor: alpha(c.line, 0.7),
              },
              wash(c.brand[50], c.surface, c.accent.soft),
            ]}
          >
            <IconTile icon="sparkles" />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T variant="heading" style={{ fontSize: 15, lineHeight: 22 }}>
                {t.title}
              </T>
              <T variant="small">{t.tagline}</T>
              {status.data?.available ? (
                <View style={{ flexDirection: 'row', marginTop: 8 }}>
                  <Badge
                    tone={status.data.remaining_today ? 'info' : 'warning'}
                    label={t.left(status.data.remaining_today)}
                  />
                </View>
              ) : null}
            </View>
          </View>

          <View style={{ gap: 16, padding: 16, backgroundColor: alpha(c.canvas, 0.6) }}>
            {activeId && conversation.isPending ? <Skeleton height={64} /> : null}
            {activeId && conversation.error ? (
              <ErrorState
                message={errorMessage(conversation.error)}
                onRetry={() => void conversation.refetch()}
              />
            ) : null}
            {!activeId ? (
              <Bubble role="assistant">
                <T style={{ lineHeight: 24 }}>{t.welcome}</T>
              </Bubble>
            ) : null}
            {messages.map((m) =>
              m.role === 'user' ? (
                <Question key={m.id} text={m.content} />
              ) : (
                <Answer
                  key={m.id}
                  message={m}
                  onFeedback={(value) => feedback.mutate({ id: m.id, value })}
                />
              ),
            )}
            {pending ? (
              <>
                <Question text={pending} />
                <View accessible accessibilityLiveRegion="polite" accessibilityLabel={t.typing}>
                  <Bubble role="assistant">
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <TypingDots />
                      <T variant="muted">{t.typing}</T>
                    </View>
                  </Bubble>
                </View>
              </>
            ) : null}
            {!activeId && available ? (
              <View style={{ gap: 10, marginTop: 8 }}>
                <T variant="small" style={{ fontWeight: '600' }}>
                  {t.suggested}
                </T>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {t.suggestions.map((question) => (
                    <Pressable
                      key={question}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: send.isPending }}
                      disabled={send.isPending}
                      onPress={() => ask(question)}
                      style={({ pressed }) => ({
                        minHeight: 44,
                        justifyContent: 'center',
                        paddingHorizontal: 16,
                        paddingVertical: 8,
                        borderWidth: 1,
                        borderRadius: 22,
                        borderColor: c.brand[200],
                        backgroundColor: pressed ? c.brand[50] : c.surface,
                        opacity: send.isPending ? 0.5 : 1,
                      })}
                    >
                      <T variant="label" color={c.brand[700]}>
                        {question}
                      </T>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
            {failed ? (
              <Callout tone="danger" title={failed.message}>
                <T variant="muted">Your question was not answered.</T>
                <View style={{ marginTop: 8 }}>
                  <Button
                    label={t.retry}
                    variant="secondary"
                    size="sm"
                    icon="rotate-ccw"
                    disabled={!available}
                    onPress={() => ask(failed.question)}
                  />
                </View>
              </Callout>
            ) : null}
          </View>

          <View
            style={{
              gap: 12,
              padding: 16,
              borderTopWidth: 1,
              borderTopColor: alpha(c.line, 0.7),
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Field
                  label={t.question}
                  hideLabel
                  value={draft}
                  onChangeText={setDraft}
                  placeholder={available ? t.placeholder : 'Not available now'}
                  editable={available && !send.isPending}
                  maxLength={MAX_QUESTION}
                  multiline
                  returnKeyType="send"
                  submitBehavior="submit"
                  onSubmitEditing={() => ask(draft)}
                  style={{ minHeight: 68, maxHeight: 140 }}
                />
              </View>
              <Button
                label={t.send}
                icon="send"
                busy={send.isPending}
                disabled={!available || !draft.trim()}
                onPress={() => ask(draft)}
              />
            </View>
            <T variant="small">{t.disclaimer}</T>
          </View>
        </Card>

        <Card title={t.history} icon="history" tone="info" flush>
          {conversations.data?.length ? (
            <View style={{ gap: 4, paddingHorizontal: 12, paddingBottom: 16 }}>
              {conversations.data.map((item) => {
                const on = item.id === activeId;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${on ? 'Open now. ' : ''}${item.title}`}
                    accessibilityState={{ selected: on }}
                    onPress={() => {
                      setActiveId(item.id);
                      setFailed(null);
                    }}
                    style={({ pressed }) => ({
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderRadius: radius.control,
                      backgroundColor: on ? c.brand[50] : pressed ? c.subtle : 'transparent',
                    })}
                  >
                    <T
                      numberOfLines={2}
                      color={on ? c.brand[800] : undefined}
                      style={{ fontWeight: on ? '600' : '400' }}
                    >
                      {item.title}
                    </T>
                    <T variant="small" style={{ marginTop: 2 }}>
                      {formatDateTime(item.updated_at)}
                    </T>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <View style={{ paddingHorizontal: 20, paddingBottom: 20 }}>
              {conversations.isPending ? (
                <Skeleton height={44} />
              ) : conversations.isError ? (
                <ErrorState
                  message="Your conversations could not be loaded."
                  onRetry={() => void conversations.refetch()}
                />
              ) : (
                <T variant="muted">{t.noHistory}</T>
              )}
            </View>
          )}
        </Card>
      </Cards>
      <ConfirmDialog
        open={confirmClear}
        title={t.clearTitle}
        detail={t.clearBody}
        confirmLabel="Delete"
        busy={clear.isPending}
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => {
          if (activeId) clear.mutate(activeId);
        }}
      />
    </Page>
  );
}
