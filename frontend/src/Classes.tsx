import { useWorkspace } from './ui'
import StudentClassroom from './classroom/StudentClassroom'
import TeacherClassroom from './classroom/TeacherClassroom'

export default function Classes({ embedded = false }: { embedded?: boolean }) {
  const { user } = useWorkspace()
  if (user.role === 'teacher') {
    return <TeacherClassroom embedded={embedded} />
  }
  return <StudentClassroom embedded={embedded} />
}
