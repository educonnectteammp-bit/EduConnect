import { useLocalSearchParams } from 'expo-router';
import { MessageScreen } from '@/screens/inbox';

export default function Message() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MessageScreen id={id} />;
}
