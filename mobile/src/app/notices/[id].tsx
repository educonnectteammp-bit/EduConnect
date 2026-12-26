import { useLocalSearchParams } from 'expo-router';
import { NoticeScreen } from '@/screens/notices';

export default function Notice() {
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  return <NoticeScreen id={id} from={from} />;
}
