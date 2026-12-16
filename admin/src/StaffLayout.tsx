import type { Permission, Role } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { isLimitedPath, UserMenu } from '@educonnect/screens';
import { Badge, SidebarLayout, ToastProvider, type NavItem } from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BellRing,
  FolderOpen,
  Megaphone,
  Sparkles,
  SquarePen,
  BookOpen,
  Building,
  Building2,
  CalendarRange,
  ChartColumn,
  ClipboardCheck,
  ClipboardList,
  ClipboardPenLine,
  FileChartColumn,
  FileSpreadsheet,
  FileUp,
  GraduationCap,
  History,
  IndianRupee,
  KeyRound,
  Landmark,
  Layers,
  LayoutDashboard,
  MailCheck,
  MailQuestion,
  MessagesSquare,
  Library,
  NotebookPen,
  ReceiptIndianRupee,
  ScrollText,
  Send,
  Settings,
  TriangleAlert,
  UserCog,
  School,
  UserPlus,
  UserRound,
  Users,
  UsersRound,
  Wallet,
} from 'lucide-react';
import { HeaderSearch, InstitutionSwitcher, NotificationBell } from './components/HeaderTools';
import { useScopedInstitutionName } from './lib/useScopedInstitution';
import { brand } from './lib/api';
import { env } from './lib/env';

interface StaffNavItem extends NavItem {
  roles?: Role[];
  permission?: Permission;
  /** Shown when the user holds any one of these. */
  anyPermission?: Permission[];
}

const ADMINS: Role[] = ['SUPER_ADMIN', 'COLLEGE_ADMIN'];

/** Only screens that exist, and only those the signed-in role can open. */
const staffNav: StaffNavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true, section: 'Overview' },
  {
    to: '/analytics',
    label: 'Analytics',
    icon: ChartColumn,
    roles: ADMINS,
    permission: 'reports.read',
    section: 'Overview',
  },
  {
    to: '/reports',
    label: 'Reports',
    icon: FileChartColumn,
    roles: ADMINS,
    permission: 'reports.read',
    section: 'Overview',
  },
  {
    to: '/classes',
    label: 'My classes',
    icon: GraduationCap,
    roles: ['TEACHER'],
    section: 'Overview',
  },
  {
    to: '/attendance',
    label: 'Take attendance',
    icon: ClipboardCheck,
    permission: 'attendance.mark',
    section: 'Attendance',
    end: true,
  },
  {
    to: '/attendance/records',
    label: 'Attendance records',
    icon: History,
    permission: 'attendance.read',
    section: 'Attendance',
  },
  {
    to: '/attendance/reports',
    label: 'Attendance reports',
    icon: FileChartColumn,
    permission: 'attendance.read',
    section: 'Attendance',
  },
  {
    to: '/attendance/shortages',
    label: 'Shortages',
    icon: TriangleAlert,
    permission: 'attendance.read',
    section: 'Attendance',
  },
  {
    to: '/exams',
    label: 'Examinations',
    icon: NotebookPen,
    roles: ADMINS,
    permission: 'exams.manage',
    section: 'Examinations',
  },
  {
    to: '/marks',
    label: 'Marks entry',
    icon: ClipboardPenLine,
    permission: 'marks.read',
    section: 'Examinations',
  },
  {
    to: '/exam-reports',
    label: 'Exam reports',
    icon: ChartColumn,
    permission: 'reports.read',
    section: 'Examinations',
  },
  {
    to: '/fees',
    label: 'Student fees',
    icon: IndianRupee,
    roles: ADMINS,
    permission: 'fees.manage',
    section: 'Fees',
    end: true,
  },
  {
    to: '/fees/structures',
    label: 'Fee structures',
    icon: ReceiptIndianRupee,
    roles: ADMINS,
    permission: 'fees.manage',
    section: 'Fees',
  },
  {
    to: '/fees/payments',
    label: 'Payments',
    icon: Wallet,
    roles: ADMINS,
    permission: 'fees.manage',
    section: 'Fees',
  },
  {
    to: '/fees/reports',
    label: 'Fee reports',
    icon: FileSpreadsheet,
    roles: ADMINS,
    permission: 'reports.read',
    section: 'Fees',
  },
  {
    to: '/notices',
    label: 'Notices and events',
    icon: Megaphone,
    permission: 'announcements.read',
    section: 'Communication',
  },
  {
    to: '/announcements',
    label: 'Announcements',
    icon: SquarePen,
    permission: 'announcements.manage',
    section: 'Communication',
  },
  {
    to: '/ai',
    label: 'EduConnect AI',
    icon: Sparkles,
    roles: ADMINS,
    permission: 'ai.manage',
    section: 'Communication',
  },
  {
    to: '/forms',
    label: 'Forms',
    icon: ClipboardList,
    anyPermission: ['forms.manage', 'forms.read'],
    section: 'Communication',
  },
  {
    to: '/documents',
    label: 'Documents',
    icon: FolderOpen,
    roles: ADMINS,
    permission: 'students.read',
    section: 'Communication',
  },
  {
    to: '/queries',
    label: 'Queries',
    icon: MessagesSquare,
    permission: 'feedback.respond',
    section: 'Communication',
  },
  {
    to: '/notifications',
    label: 'Notifications',
    icon: Send,
    roles: ADMINS,
    permission: 'notifications.manage',
    section: 'Communication',
  },
  {
    to: '/reminders',
    label: 'Reminders',
    icon: BellRing,
    roles: ADMINS,
    permission: 'notifications.manage',
    section: 'Communication',
  },
  {
    to: '/students',
    label: 'Students',
    icon: Users,
    permission: 'students.read',
    section: 'People',
    end: true,
  },
  {
    to: '/students/import',
    label: 'Import students',
    icon: FileUp,
    roles: ADMINS,
    permission: 'students.manage',
    section: 'People',
  },
  {
    to: '/teachers',
    label: 'Teachers',
    icon: GraduationCap,
    roles: ADMINS,
    permission: 'teachers.read',
    section: 'People',
  },
  {
    to: '/assignments',
    label: 'Teaching assignments',
    icon: ClipboardList,
    roles: ADMINS,
    permission: 'academics.read',
    section: 'People',
  },
  {
    to: '/parents',
    label: 'Parents',
    icon: UsersRound,
    roles: ADMINS,
    permission: 'parents.read',
    section: 'People',
  },
  {
    to: '/signups',
    label: 'Sign-up requests',
    icon: UserPlus,
    permission: 'signups.approve',
    section: 'People',
  },
  {
    to: '/class-requests',
    label: 'Class requests',
    icon: School,
    roles: ADMINS,
    permission: 'students.manage',
    section: 'People',
  },
  {
    to: '/contact-requests',
    label: 'Change requests',
    icon: MailQuestion,
    roles: ADMINS,
    permission: 'parents.manage',
    section: 'People',
  },
  {
    to: '/academics/departments',
    label: 'Departments',
    icon: Building,
    roles: ADMINS,
    permission: 'academics.read',
    section: 'Academic structure',
  },
  {
    to: '/academics/courses',
    label: 'Courses',
    icon: Library,
    roles: ADMINS,
    permission: 'academics.read',
    section: 'Academic structure',
  },
  {
    to: '/academics/academic-years',
    label: 'Academic years',
    icon: CalendarRange,
    roles: ADMINS,
    permission: 'academics.read',
    section: 'Academic structure',
  },
  {
    to: '/academics/semesters',
    label: 'Semesters',
    icon: Layers,
    roles: ADMINS,
    permission: 'academics.read',
    section: 'Academic structure',
  },
  {
    to: '/academics/divisions',
    label: 'Divisions',
    icon: Landmark,
    roles: ADMINS,
    permission: 'academics.read',
    section: 'Academic structure',
  },
  {
    to: '/academics/subjects',
    label: 'Subjects',
    icon: BookOpen,
    roles: ADMINS,
    permission: 'academics.read',
    section: 'Academic structure',
  },
  {
    to: '/college',
    label: 'College and settings',
    icon: Settings,
    roles: ADMINS,
    permission: 'institutions.read',
    section: 'Administration',
  },
  {
    to: '/colleges',
    label: 'Colleges',
    icon: Building2,
    roles: ['SUPER_ADMIN'],
    section: 'Administration',
  },
  {
    to: '/users',
    label: 'Users',
    icon: UserCog,
    permission: 'users.read',
    section: 'Administration',
  },
  {
    to: '/accounts',
    label: 'Accounts',
    icon: MailCheck,
    roles: ADMINS,
    permission: 'users.read',
    section: 'Administration',
  },
  {
    to: '/roles',
    label: 'Roles and permissions',
    icon: KeyRound,
    roles: ADMINS,
    permission: 'users.read',
    section: 'Administration',
  },
  {
    to: '/audit',
    label: 'Audit log',
    icon: ScrollText,
    roles: ADMINS,
    permission: 'audit.read',
    section: 'Administration',
  },
  { to: '/account', label: 'Account', icon: UserRound, section: 'You' },
  { to: '/system', label: 'System status', icon: Activity, section: 'You' },
];

export function StaffLayout() {
  const { api, user, can, hasRole } = useAuth();
  const scopedName = useScopedInstitutionName();
  const isAdmin = hasRole(...ADMINS);
  // Waiting sign-ups and parent links, for the badge (ADR-055). A super admin sees it
  // once a college is chosen; errors only hide the badge.
  const signups = useQuery({
    queryKey: ['admin', 'signups', 'summary'],
    queryFn: ({ signal }) => api.signups.summary(signal),
    enabled: can('signups.approve') && !!user?.institution,
    refetchInterval: 120_000,
    retry: false,
  });
  const waiting = signups.data ? signups.data.accounts_ready + signups.data.links : 0;
  const navItems = staffNav
    .filter(
      (item) =>
        (!item.roles || (user && item.roles.includes(user.role))) &&
        (!item.permission || can(item.permission)) &&
        (!item.anyPermission || item.anyPermission.some((p) => can(p))) &&
        // Waiting for approval: only the home page and the account settings.
        (!user?.limited || isLimitedPath(item.to)),
    )
    .map((item) => (item.to === '/signups' && waiting ? { ...item, badge: waiting } : item));
  const caption =
    user?.institution?.name ??
    (hasRole('SUPER_ADMIN') ? (scopedName ?? 'All colleges') : brand.caption);

  return (
    <ToastProvider>
      <SidebarLayout
        brand={{ ...brand, caption }}
        navItems={navItems}
        headerContent={isAdmin && can('students.read') ? <HeaderSearch /> : null}
        headerActions={
          <>
            {env.isProduction ? null : (
              <span className="hidden md:inline-flex">
                <Badge tone="warning">{env.mode}</Badge>
              </span>
            )}
            {hasRole('SUPER_ADMIN') ? <InstitutionSwitcher /> : null}
            <NotificationBell />
            <UserMenu />
          </>
        }
        footer="EduConnect · Smart College Management"
      />
    </ToastProvider>
  );
}
