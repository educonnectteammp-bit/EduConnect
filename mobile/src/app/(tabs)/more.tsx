import { STRINGS } from '@educonnect/api-client';
import { router } from 'expo-router';
import { Linking } from 'react-native';
import { Card, Header, ListRow, Screen, StatusNote } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { config } from '@/lib/config';

export default function More() {
  const { role, user } = useAuth();
  const t = STRINGS.nav;
  return (
    <Screen>
      <Header title="More" subtitle={user?.full_name} />
      <Card>
        {role === 'family' && !user?.limited ? (
          <ListRow icon="wallet-outline" title={t.fees} onPress={() => router.push('/fees')} />
        ) : null}
        {user?.limited ? null : (
          <ListRow
            icon="megaphone-outline"
            title={t.notices}
            onPress={() => router.push('/notices')}
          />
        )}
        {user?.limited ? null : (
          <ListRow
            icon="calendar-number-outline"
            title={t.events}
            onPress={() => router.push('/events')}
          />
        )}
        {role === 'family' && !user?.limited ? (
          <>
            <ListRow
              icon="clipboard-outline"
              title={t.forms}
              onPress={() => router.push('/forms')}
            />
            <ListRow
              icon="folder-open-outline"
              title={t.documentsOnWeb}
              accessibilityLabel={`${t.documentsOnWeb}. Opens the web portal.`}
              onPress={() => void Linking.openURL(`${config.portalUrl}/documents`)}
            />
          </>
        ) : null}
        {user?.role === 'STUDENT' && !user.limited ? (
          <ListRow icon="sparkles-outline" title={t.ai} onPress={() => router.push('/ai')} />
        ) : null}
        <ListRow
          icon="settings-outline"
          title={t.settings}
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
