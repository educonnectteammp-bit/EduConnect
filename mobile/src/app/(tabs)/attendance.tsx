import { useLocalSearchParams } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { FamilyAttendance } from '@/screens/familyAttendance';
import { TeacherAttendance } from '@/screens/teacher';

export default function Attendance() {
  const { division, subject } = useLocalSearchParams<{ division?: string; subject?: string }>();
  return useAuth().role === 'teacher' ? (
    <TeacherAttendance division={division} subject={subject} />
  ) : (
    <FamilyAttendance />
  );
}
