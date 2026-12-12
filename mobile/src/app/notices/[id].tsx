import { useLocalSearchParams } from 'expo-router';
import { NoticeScreen } from '@/screens/shared';

export default function Notice() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <NoticeScreen id={id} />;
}
