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
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Field,
  ListRow,
  LoadingCards,
  Row,
  Screen,
  StatusNote,
  T,
  useToast,
} from '@/components/ui';
import { api } from '@/lib/api';
import { config } from '@/lib/config';
import { errorMessage, formatDateTime } from '@/lib/format';
import { appRouteFor } from '@/lib/links';
import { useTheme } from '@/lib/theme';

const t = STRINGS.ai;
const MAX_QUESTION = 1000;
const aiKey = ['ai'] as const;
const conversationsKey = [...aiKey, 'conversations'] as const;
const statusKey = [...aiKey, 'status'] as const;
const conversationKey = (id: string | null) => [...aiKey, 'conversation', id] as const;

/** Where a source opens: the app's own screen, else the web portal (documents, office). */
export function openSource(link: string) {
  const route = appRouteFor(link);
  if (route) router.push(route as Href);
  else void WebBrowser.openBrowserAsync(`${config.portalUrl}${link}`);
}

function Sources({ sources }: { sources: AiSource[] }) {
  const { c } = useTheme();
  if (!sources.length) return null;
  return (
    <View style={{ gap: 4, marginTop: 4 }}>
      <T variant="label">{t.sources}</T>
      {sources.map((source) =>
        source.link ? (
          <Pressable
            key={`${source.kind}-${source.title}-${source.link}`}
            accessibilityRole="link"
            accessibilityLabel={`${t.sources}: ${source.title}`}
            onPress={() => openSource(source.link as string)}
            style={{ minHeight: 32, justifyContent: 'center' }}
          >
            <T variant="muted" color={c.brand[700]} style={{ textDecorationLine: 'underline' }}>
              {source.title}
            </T>
          </Pressable>
        ) : (
          <T key={`${source.kind}-${source.title}`} variant="muted">
            {`${source.title} (college document)`}
          </T>
        ),
      )}
    </View>
  );
}

function IconButton({
  icon,
  label,
  pressed,
  color,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  pressed?: boolean;
  color?: string;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={pressed === undefined ? undefined : { selected: pressed }}
      onPress={onPress}
      hitSlop={6}
      style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
    >
      <Ionicons name={icon} size={20} color={color ?? c['ink-muted']} />
    </Pressable>
  );
}

function Answer({
  message,
  onFeedback,
}: {
  message: AiMessage;
  onFeedback: (value: AiFeedback | null) => void;
}) {
  const { c } = useTheme();
  const helpful = message.feedback === 'helpful';
  const unhelpful = message.feedback === 'unhelpful';
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        maxWidth: '94%',
        backgroundColor: c.surface,
        borderColor: c.line,
        borderWidth: 1,
        borderRadius: 16,
        borderBottomLeftRadius: 4,
        padding: 12,
        gap: 4,
      }}
    >
      {/* Long-press selects the text, so it can be copied with Android's own menu. */}
      <T variant="body" selectable>
        {message.content}
      </T>
      <Sources sources={message.sources} />
      <Row style={{ justifyContent: 'flex-end', marginTop: 2 }}>
        <IconButton
          icon="share-outline"
          label="Share or copy answer"
          onPress={() => void Share.share({ message: message.content })}
        />
        <IconButton
          icon={helpful ? 'thumbs-up' : 'thumbs-up-outline'}
          label={t.helpful}
          pressed={helpful}
          color={helpful ? c.brand[700] : undefined}
          onPress={() => onFeedback(helpful ? null : 'helpful')}
        />
        <IconButton
          icon={unhelpful ? 'thumbs-down' : 'thumbs-down-outline'}
          label={t.unhelpful}
          pressed={unhelpful}
          color={unhelpful ? c['danger-solid'] : undefined}
          onPress={() => onFeedback(unhelpful ? null : 'unhelpful')}
        />
      </Row>
    </View>
  );
}

function Question({ text }: { text: string }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        alignSelf: 'flex-end',
        maxWidth: '85%',
        backgroundColor: c.primary,
        borderRadius: 16,
        borderBottomRightRadius: 4,
        paddingHorizontal: 14,
        paddingVertical: 10,
      }}
    >
      <T variant="body" color={c['on-primary']} selectable>
        {text}
      </T>
    </View>
  );
}

export function AiScreen() {
  const { c } = useTheme();
  const toast = useToast();
  const queryClient = useQueryClient();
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
  const confirmClear = () => {
    if (!activeId) return;
    Alert.alert(t.clearTitle, t.clearBody, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => clear.mutate(activeId) },
    ]);
  };

  return (
    <Screen
      edges={[]}
      refreshing={status.isRefetching}
      onRefresh={() => {
        void status.refetch();
        void conversations.refetch();
      }}
    >
      <T variant="muted">{t.subtitle}</T>
      {status.isPending ? <LoadingCards label="Loading EduConnect AI" count={1} /> : null}
      {status.error ? (
        <ErrorState message={errorMessage(status.error)} onRetry={() => void status.refetch()} />
      ) : null}
      {status.data && !status.data.enabled ? (
        <StatusNote
          icon="information-circle-outline"
          title={t.disabled}
          detail="Ask your college office if you would like it turned on."
        />
      ) : null}
      {status.data?.enabled && !status.data.configured ? (
        <StatusNote icon="cloud-offline-outline" title={t.unavailable} />
      ) : null}

      <Card
        title={t.title}
        icon="sparkles-outline"
        action={
          status.data?.enabled ? (
            <Badge
              label={t.left(status.data.remaining_today)}
              tone={status.data.remaining_today ? 'neutral' : 'warning'}
            />
          ) : undefined
        }
      >
        <T variant="small">{t.tagline}</T>
        <Row style={{ gap: 8, flexWrap: 'wrap' }}>
          <Button label={t.newConversation} variant="secondary" icon="add" onPress={startNew} />
          {activeId ? (
            <Button
              label={t.clearConversation}
              variant="secondary"
              icon="trash-outline"
              busy={clear.isPending}
              onPress={confirmClear}
            />
          ) : null}
        </Row>

        <View style={{ gap: 10, marginTop: 6 }}>
          {!activeId && !pending ? (
            <>
              <T variant="body">{t.welcome}</T>
              <T variant="label">{t.suggested}</T>
              <View style={{ gap: 6 }}>
                {t.suggestions.map((question) => (
                  <Pressable
                    key={question}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !available || send.isPending }}
                    disabled={!available || send.isPending}
                    onPress={() => ask(question)}
                    style={({ pressed }) => ({
                      borderWidth: 1,
                      borderColor: c['line-strong'],
                      borderRadius: 999,
                      paddingHorizontal: 14,
                      paddingVertical: 10,
                      minHeight: 44,
                      justifyContent: 'center',
                      opacity: !available ? 0.5 : pressed ? 0.8 : 1,
                    })}
                  >
                    <T variant="muted" color={c.ink}>
                      {question}
                    </T>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}

          {activeId && conversation.isPending ? <LoadingCards count={1} /> : null}
          {activeId && conversation.error ? (
            <ErrorState
              message={errorMessage(conversation.error)}
              onRetry={() => void conversation.refetch()}
            />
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
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
                accessible
                accessibilityLiveRegion="polite"
                accessibilityLabel={t.typing}
              >
                <ActivityIndicator color={c.primary} />
                <T variant="muted">{t.typing}</T>
              </View>
            </>
          ) : null}
          {failed ? (
            <View style={{ gap: 6 }}>
              <Question text={failed.question} />
              <StatusNote icon="alert-circle-outline" title={failed.message} />
              <Button
                label={t.retry}
                variant="secondary"
                icon="refresh"
                disabled={!available}
                onPress={() => ask(failed.question)}
              />
            </View>
          ) : null}
        </View>

        <Field
          label={t.question}
          value={draft}
          onChangeText={setDraft}
          placeholder={available ? t.placeholder : t.unavailable}
          editable={available && !send.isPending}
          maxLength={MAX_QUESTION}
          multiline
          returnKeyType="send"
          submitBehavior="submit"
          onSubmitEditing={() => ask(draft)}
        />
        <Button
          label={t.send}
          icon="send"
          busy={send.isPending}
          disabled={!available || !draft.trim()}
          onPress={() => ask(draft)}
        />
        <T variant="small">{t.disclaimer}</T>
      </Card>

      <Card title={t.history} icon="time-outline">
        {conversations.isPending ? (
          <LoadingCards count={1} />
        ) : conversations.data?.length ? (
          conversations.data.map((item) => (
            <ListRow
              key={item.id}
              title={item.title}
              subtitle={formatDateTime(item.updated_at)}
              accessibilityLabel={`${item.id === activeId ? 'Open now. ' : ''}${item.title}`}
              onPress={() => {
                setActiveId(item.id);
                setFailed(null);
              }}
            />
          ))
        ) : (
          <T variant="muted">{t.noHistory}</T>
        )}
      </Card>
    </Screen>
  );
}
