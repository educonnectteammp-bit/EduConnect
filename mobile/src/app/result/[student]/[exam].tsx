import { useLocalSearchParams } from 'expo-router';
import { ResultDetail } from '@/screens/familyResults';

export default function Result() {
  const { student, exam } = useLocalSearchParams<{ student: string; exam: string }>();
  return <ResultDetail studentId={student} examId={exam} />;
}
