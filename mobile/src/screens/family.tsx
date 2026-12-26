/** What the parent and student screens share: the child switcher and the student's data. */
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Icon } from '@/components/Icon';
import {
  Avatar,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingCards,
  T,
  alpha,
} from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/format';
import { divisionLabel } from '@/lib/labels';
import { useDashboard, useStudent } from '@/lib/student';
import { useTheme } from '@/lib/theme';
import { MY_CLASS_KEY } from '@/screens/chooseClass';

/** A parent with several children picks whose information the pages show. */
export function StudentSwitcher() {
  const { students, selectedId, select } = useStudent();
  const { c, radius } = useTheme();
  if (students.length < 2) return null;
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel="Showing information for"
      style={{ gap: 8 }}
    >
      <T variant="small" style={{ fontWeight: '500' }}>
        Showing information for
      </T>
      {students.map((s) => {
        const on = s.id === selectedId;
        const place = s.division_name
          ? `Semester ${s.semester_number} · ${divisionLabel(s.division_name)}`
          : s.course_name;
        return (
          <Pressable
            key={s.id}
            accessibilityRole="radio"
            accessibilityLabel={`${s.full_name}, ${place}`}
            accessibilityState={{ checked: on }}
            onPress={() => select(s.id)}
            style={({ pressed }) => ({
              minHeight: 56,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderWidth: 1,
              borderRadius: radius.card,
              borderColor: on ? c.brand[600] : alpha(c.line, 0.7),
              backgroundColor: on ? c.brand[50] : c.surface,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Avatar name={s.full_name} size={32} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T variant="strong">{s.full_name}</T>
              <T variant="small">{place}</T>
            </View>
            <View
              style={{
                width: 20,
                height: 20,
                borderRadius: 10,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: on ? 0 : 1,
                borderColor: c['line-strong'],
                backgroundColor: on ? c['brand-solid'] : 'transparent',
              }}
            >
              {on ? <Icon name="check" size={14} color="#ffffff" /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Loading, error and no-student state of the pages that follow the chosen student. */
export function useStudentData() {
  const queryClient = useQueryClient();
  const students = useStudent();
  const dashboard = useDashboard();
  const student = dashboard.data?.student ?? null;
  let state: 'loading' | 'error' | 'none' | 'ready' = 'ready';
  if (students.loading || (dashboard.isPending && students.selectedId)) state = 'loading';
  else if (students.error || dashboard.error) state = 'error';
  else if (!student) state = 'none';
  const error = students.error ?? dashboard.error;
  return {
    state,
    student,
    dashboard,
    error,
    refreshing: dashboard.isRefetching,
    refresh: () => {
      students.refetch();
      void dashboard.refetch();
      void queryClient.invalidateQueries({ queryKey: MY_CLASS_KEY });
    },
  };
}

export function Gate({
  state,
  error,
  refresh,
  what,
}: {
  state: string;
  error: unknown;
  refresh(): void;
  /** "attendance", for "We couldn't load attendance". */
  what: string;
}) {
  const { user } = useAuth();
  if (state === 'loading') return <LoadingCards label={`Loading ${what}`} />;
  if (state === 'error') {
    return (
      <ErrorState
        title={`We couldn't load ${what}`}
        message={errorMessage(error)}
        onRetry={refresh}
      />
    );
  }
  const own = user?.role === 'STUDENT';
  return (
    <Card flush>
      <EmptyState
        icon="user-round"
        title={
          own
            ? 'Your account is not linked to a student record yet'
            : 'No students linked to your account'
        }
        detail={
          own
            ? 'The college office links accounts to student records. Contact them if this is wrong.'
            : 'Ask to link your child in Settings. Attendance, results and fees appear here once the college approves the link.'
        }
        action={
          own ? undefined : (
            <Button
              label="Add a child"
              icon="user-plus"
              variant="secondary"
              size="sm"
              onPress={() => router.navigate('/settings')}
            />
          )
        }
      />
    </Card>
  );
}
