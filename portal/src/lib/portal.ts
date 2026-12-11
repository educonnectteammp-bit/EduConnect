import type { Tone } from '@educonnect/ui';

/** Query keys shared between portal screens. */
export const inboxKey = ['portal', 'inbox'] as const;
export const dashboardKey = (studentId: string | null) =>
  ['portal', 'dashboard', studentId] as const;

/** How a percentage compares with the required minimum. */
export function attendanceTone(percentage: number | null, threshold: number, short: boolean): Tone {
  if (percentage === null) return 'neutral';
  if (short) return 'danger';
  if (percentage < threshold + 5) return 'warning';
  return 'success';
}

export function attendanceLabel(percentage: number | null, threshold: number, short: boolean) {
  if (percentage === null) return 'Not enough lectures yet';
  if (short) return 'Below the required attendance';
  if (percentage < threshold + 5) return 'Close to the minimum';
  return 'On track';
}
