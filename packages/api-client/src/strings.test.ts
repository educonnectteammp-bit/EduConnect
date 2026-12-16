import { describe, expect, it } from 'vitest';
import { STRINGS, dayPart } from './strings';

describe('central strings', () => {
  it('picks the part of the day from the local clock', () => {
    expect(dayPart(new Date(2026, 11, 14, 8, 0))).toBe('morning');
    expect(dayPart(new Date(2026, 11, 14, 12, 0))).toBe('afternoon');
    expect(dayPart(new Date(2026, 11, 14, 16, 59))).toBe('afternoon');
    expect(dayPart(new Date(2026, 11, 14, 17, 0))).toBe('evening');
    expect(STRINGS.home.greeting('morning', 'Neha')).toBe('Good morning, Neha!');
  });

  it('counts days in words', () => {
    expect(STRINGS.home.attendanceDays(1, 1, 0)).toBe('1 working day · 1 present · 0 absent');
    expect(STRINGS.home.attendanceDays(12, 10, 2)).toBe('12 working days · 10 present · 2 absent');
    expect(STRINGS.nav.notifications(0)).toBe('Notifications');
    expect(STRINGS.nav.notifications(3)).toBe('Notifications, 3 unread');
  });
});
