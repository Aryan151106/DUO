import { expect, it } from 'vitest';
import { nextDate, nextOccurrence, afterQuietHours, reminderJobs } from '../../functions/src/taskSchedule';

const alarm = { id: 'r', minutesBefore: 15, targetUserId: 'both', remindAt: '2026-03-07T13:45:00Z' };
const task = {
  taskDate: '2026-03-07', startAt: '2026-03-07T14:00:00Z', timeZone: 'America/New_York',
  repeatRule: 'daily', status: 'todo', createdBy: 'a', assignedTo: 'b', reminders: [alarm],
};

it('rolls dates over weekends and year boundaries', () => {
  expect(nextDate('2026-12-31', 'daily')).toBe('2027-01-01');
  expect(nextDate('2026-03-06', 'weekdays')).toBe('2026-03-09');
  expect(nextDate('2026-03-06', 'weekly')).toBe('2026-03-13');
});

it('keeps local times across daylight saving and resets alarms for a new occurrence', () => {
  const next = nextOccurrence({ ...task, status: 'done', reminders: [alarm,
    { ...alarm, minutesBefore: -1, customRemindAt: '07:30', sent: true },
  ] }, 'series', Date.parse(task.startAt));
  expect(next?.startAt).toBe('2026-03-08T13:00:00.000Z');
  expect(next?.reminders.map(r => [r.remindAt, r.sent])).toEqual([
    ['2026-03-08T12:45:00.000Z', false], ['2026-03-08T11:30:00.000Z', false],
  ]);
});

it('skips missed dates and prevents duplicate occurrences', () => {
  const now = Date.parse('2026-03-12T14:00:00Z');
  expect(nextOccurrence(task, 's', now)?.id).toBe('s_2026-03-12');
  expect(nextOccurrence({ ...task, nextOccurrenceId: 'child' }, 's', now)).toBeNull();
});

it('isolates snoozes and suppresses completed alarms', () => {
  const later = task.startAt;
  const jobs = reminderJobs({ ...task, reminderSnoozes: { b: { r: later } } }, ['a', 'b']);
  expect(jobs.map(j => j.due)).toEqual([Date.parse(alarm.remindAt), Date.parse(later)]);
  expect(reminderJobs({ ...task, status: 'done' }, ['a'])).toEqual([]);
});

it('waits for morning across midnight', () => {
  expect(afterQuietHours(Date.parse('2026-12-31T23:30Z'), 'UTC')).toBe(Date.parse('2027-01-01T07:00Z'));
});
