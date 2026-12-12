import { useLocalSearchParams } from 'expo-router';
import { ReceiptScreen } from '@/screens/shared';

export default function Receipt() {
  const { id, no } = useLocalSearchParams<{ id: string; no?: string }>();
  return <ReceiptScreen id={id} no={no} />;
}
