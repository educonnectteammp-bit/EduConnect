/**
 * Central texts for the student and parent screens (spec S-78, decision A-190):
 * screens added or changed from Phase 3 on take their words from here, so a
 * translation later only touches this file. Shared by the web portal and the app.
 */

export type DayPart = 'morning' | 'afternoon' | 'evening';

/** The part of the day for a greeting, from the device's local clock. */
export function dayPart(date: Date = new Date()): DayPart {
  const hour = date.getHours();
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

export const STRINGS = {
  home: {
    greeting: (part: DayPart, name: string) => `Good ${part}, ${name}!`,
    overviewStudent: "Here's your academic overview.",
    overviewParent: "Here's the academic overview of your children.",
    quickActions: 'Quick actions',
    events: 'Upcoming events',
    allEvents: 'All events',
    noEvents: 'No events coming up.',
    attendanceDays: (working: number, present: number, absent: number) =>
      `${working} working ${working === 1 ? 'day' : 'days'} · ${present} present · ${absent} absent`,
    leaveDays: (leave: number) => `${leave} on leave`,
    recentMessages: 'Recent messages',
  },
  attendance: {
    title: 'My Attendance',
    titleFor: (name: string) => `Attendance · ${name}`,
    workingDays: 'Working days',
    presentDays: 'Present days',
    absentDays: 'Absent days',
    leaveDays: 'Leave days',
    belowLimit: 'Your attendance is below the required college limit.',
    belowLimitFor: (name: string) => `${name}'s attendance is below the required college limit.`,
    currentAndRequired: (current: number | null, required: number) =>
      `Current attendance: ${current ?? '–'}%. Required attendance: ${required}%.`,
    subjectsBelow: (list: string) => `Below the limit in ${list}.`,
    guidance:
      'If you missed lectures for a valid reason, contact your class teacher or the college office (Ask the Office). Attendance can only be corrected by the college.',
    howTitle: 'How the percentage is calculated',
    how: (
      leavePolicy: 'exclude' | 'present' | 'absent',
      threshold: number,
      minSessions: number,
    ) => [
      'Attendance is taken for every lecture. Percentage = lectures attended ÷ lectures counted × 100, rounded to two decimals.',
      leavePolicy === 'present'
        ? 'Approved leave counts as attended.'
        : leavePolicy === 'absent'
          ? 'Approved leave counts as not attended.'
          : 'Approved leave is left out: it counts neither for nor against you.',
      'Only lectures the teacher has submitted count; cancelled lectures do not.',
      `The college requires ${threshold}%. The warning shows once at least ${minSessions} lectures are counted.`,
      'A day counts as present when you attended at least one lecture that day.',
    ],
    month: 'Month',
    from: 'From',
    to: 'To',
    clearDates: 'Show the whole semester',
    badRange: 'The start date must be before the end date.',
    missed: (n: number) => `${n} missed`,
    noMatch: 'No lectures match these filters.',
  },
  results: {
    academicYear: 'Academic year',
    semester: 'Semester',
    examination: 'Examination',
    allYears: 'All years',
    allSemesters: 'All semesters',
    allExams: 'All examinations',
    semesterN: (n: number) => `Semester ${n}`,
    noMatch: 'No published results match these filters.',
    print: 'Print',
    printedNote: (printedOn: string, publishedOn: string) =>
      `Printed from EduConnect on ${printedOn}. Result published on ${publishedOn}. Only results published by the college are shown.`,
  },
  fees: {
    breakdown: 'Fee breakdown',
    category: 'Category',
    total: 'Total',
    paid: 'Paid',
    outstanding: 'Outstanding',
    reference: 'Transaction reference',
    date: 'Payment date',
    method: 'Payment method',
    amount: 'Amount',
    status: 'Payment status',
    paymentStatus: {
      paid: 'Paid',
      pending: 'Pending',
      failed: 'Failed',
      refunded: 'Refunded',
    },
    paymentStatusHint: {
      paid: 'Confirmed by the college.',
      pending: 'Cheque or DD waiting for the bank; the receipt comes once it clears.',
      failed: 'Returned unpaid by the bank.',
      refunded: 'Reversed by the college.',
    },
    noReceipt: 'Receipt once confirmed',
  },
  inbox: {
    title: 'Inbox',
    search: 'Search messages',
    category: 'Category',
    allCategories: 'All categories',
    categories: {
      general: 'General',
      academic: 'Academic',
      attendance: 'Attendance',
      fees: 'Fees',
      exam: 'Examinations',
      events: 'Events',
      account: 'Account',
      important: 'Important',
    },
    all: 'All messages',
    unread: (n: number | null) => (n === null ? 'Unread' : `Unread (${n})`),
    archived: 'Archived',
    archive: 'Archive',
    unarchive: 'Move to inbox',
    archivedToast: 'Moved to Archived.',
    unarchivedToast: 'Moved back to the inbox.',
    from: (sender: string, automatic: boolean) =>
      automatic ? `From ${sender} (automatic)` : `From ${sender}`,
    attachments: (n: number) => (n === 1 ? '1 attachment' : `${n} attachments`),
    noMatch: 'No messages match your search.',
    noArchived: 'Nothing archived.',
  },
  events: {
    title: 'Events',
    description: 'College activities and events for you, with date, time and place.',
    upcoming: 'Upcoming',
    past: 'Past',
    search: 'Search events',
    category: 'Category',
    allCategories: 'All categories',
    categories: {
      general: 'General',
      academic: 'Academic',
      exam: 'Examinations',
      fee: 'Fees',
      event: 'Events',
      holiday: 'Holidays',
      emergency: 'Emergency',
    } as Record<string, string>,
    organizer: 'Organised by',
    registration: 'Registration',
    venue: 'Venue',
    details: 'Details',
    noUpcoming: 'No events coming up.',
    noPast: 'No past events.',
    noMatch: 'No events match your search.',
    attachments: (n: number) => (n === 1 ? '1 attachment' : `${n} attachments`),
  },
  forms: {
    status: {
      not_started: 'Not started',
      draft: 'Draft',
      submitted: 'Submitted',
      under_review: 'Under review',
      approved: 'Approved',
      rejected: 'Rejected',
      changes_requested: 'Changes requested',
    },
    saveDraft: 'Save draft',
    draftSaved: 'Draft saved. Files are attached only when you submit.',
    draftSavedAt: (when: string) => `Draft saved ${when}`,
    discardDraft: 'Discard draft',
    draftDiscarded: 'Draft discarded.',
    draftNote: 'A draft keeps your answers. Choose the files when you submit.',
  },
  actions: {
    attendance: 'View attendance',
    results: 'View results',
    fees: 'View fees',
    forms: 'Fill forms',
    askOffice: 'Ask the Office',
    inbox: 'Open inbox',
  },
  // EduConnect AI, the spec's words (S-88, S-90).
  ai: {
    title: 'EduConnect AI',
    tagline: 'Your smart college companion.',
    subtitle: 'Ask me anything about your college and EduConnect.',
    welcome:
      "Hello! I'm your EduConnect AI assistant.\nI can help you understand your attendance, fees, examination updates, college notices and how to use EduConnect.\nWhat would you like to know?",
    suggestions: [
      'How can I check my attendance?',
      'What fees are pending?',
      'Where can I see my results?',
      'What are the latest college notices?',
      'How do I download a receipt?',
      'How can I link my parent account?',
    ],
    disclaimer:
      'EduConnect AI provides assistance based on approved college information. For official decisions or corrections, contact your college office.',
    unavailable: 'EduConnect AI is temporarily unavailable. Please try again later.',
    disabled: 'EduConnect AI is not turned on for your college.',
    typing: 'EduConnect AI is typing…',
    question: 'Your question',
    placeholder: 'Type your question…',
    send: 'Send',
    sources: 'Sources',
    suggested: 'Suggested questions',
    history: 'Conversation history',
    noHistory: 'No conversations yet.',
    newConversation: 'New conversation',
    clearConversation: 'Clear conversation',
    clearTitle: 'Delete this conversation?',
    clearBody: 'The questions and answers are deleted for good.',
    cleared: 'Conversation deleted.',
    retry: 'Retry',
    helpful: 'Helpful',
    unhelpful: 'Not helpful',
    left: (n: number) => `${n} question${n === 1 ? '' : 's'} left today`,
  },
  nav: {
    home: 'Home',
    attendance: 'Attendance',
    results: 'Results',
    fees: 'Fees',
    inbox: 'Inbox',
    notices: 'Notices',
    events: 'Events',
    forms: 'Forms',
    documents: 'Documents',
    documentsOnWeb: 'Documents – open on the web',
    askOffice: 'Ask the Office',
    myDetails: 'My Details',
    ai: 'EduConnect AI',
    messageSettings: 'Message settings',
    settings: 'Settings',
    serviceStatus: 'Service status',
    more: 'More',
    notifications: (unread: number) =>
      unread ? `Notifications, ${unread} unread` : 'Notifications',
  },
} as const;
