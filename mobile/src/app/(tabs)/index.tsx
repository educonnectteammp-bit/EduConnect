import { useAuth } from '@/lib/auth';
import { FamilyHome } from '@/screens/family';
import { TeacherHome } from '@/screens/teacher';

export default function Home() {
  return useAuth().role === 'teacher' ? <TeacherHome /> : <FamilyHome />;
}
