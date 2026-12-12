import { useLocalSearchParams } from 'expo-router';
import { MessageScreen } from '@/screens/shared';

export default function Message() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MessageScreen id={id} />;
}
