import { router } from 'expo-router';
import { Card, Header, ListRow, Screen, StatusNote } from '@/components/ui';
import { useAuth } from '@/lib/auth';

export default function More() {
  const { role, user } = useAuth();
  return (
    <Screen>
      <Header title="More" subtitle={user?.full_name} />
      <Card>
        <ListRow
          icon="megaphone-outline"
          title="Notices and events"
          onPress={() => router.push('/notices')}
        />
        {role === 'family' ? (
          <>
            <ListRow icon="clipboard-outline" title="Forms" onPress={() => router.push('/forms')} />
            <ListRow
              icon="folder-open-outline"
              title="Documents"
              onPress={() => router.push('/documents')}
            />
          </>
        ) : null}
        <ListRow
          icon="settings-outline"
          title="Settings"
          onPress={() => router.push('/settings')}
        />
      </Card>
      {role === 'family' ? (
        <StatusNote
          icon="globe-outline"
          title="Also on the web portal"
          detail="Raising a query with the college and updating your profile are done on the web portal."
        />
      ) : null}
    </Screen>
  );
}
