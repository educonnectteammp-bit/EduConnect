import { StudentRecordPage } from '@educonnect/screens';
import { useParams } from 'react-router';

export function StudentPage() {
  const { studentId = '' } = useParams();
  return <StudentRecordPage studentId={studentId} backTo={{ to: '/', label: 'Home' }} />;
}
