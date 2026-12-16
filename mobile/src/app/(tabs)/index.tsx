import { useAuth } from '@/lib/auth';
import { PendingHome } from '@/screens/emailVerification';
import { FamilyHome } from '@/screens/family';
import { TeacherHome } from '@/screens/teacher';

export default function Home() {
  const { role, user } = useAuth();
  // Waiting for the college's approval: the API refuses college data until then.
  if (user?.limited) return <PendingHome />;
  return role === 'teacher' ? <TeacherHome /> : <FamilyHome />;
}
