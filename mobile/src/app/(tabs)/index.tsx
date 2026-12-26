import { useAuth } from '@/lib/auth';
import { FamilyHome } from '@/screens/familyHome';
import { PendingHome } from '@/screens/pendingHome';
import { TeacherHome } from '@/screens/teacher';

export default function Home() {
  const { role, user } = useAuth();
  // Waiting for the college's approval: the API refuses college data until then.
  if (user?.limited) return <PendingHome />;
  return role === 'teacher' ? <TeacherHome /> : <FamilyHome />;
}
