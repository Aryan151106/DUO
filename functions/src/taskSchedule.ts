export type Reminder = {
  id: string; remindAt: string; targetUserId: string; minutesBefore: number;
  alsoRemindCreator?: boolean; personalMessage?: string; sent?: boolean;
  customRemindAt?: string; snoozedUntil?: string | null;
};
export type ScheduledTask = {
  taskDate: string; timeZone?: string; startAt?: string | null;
  repeatRule?: string; status: string; createdBy: string; assignedTo: string;
  reminders?: Reminder[]; reminderSnoozes?: Record<string, Record<string, string>>;
  priority?: string; deleted_at?: string | null; deletedAt?: unknown; seriesId?: string;
  nextOccurrenceId?: string;
};

const clocks = new Map<string, Intl.DateTimeFormat>();
export function localParts(ms: number, zone = 'UTC') {
  let clock = clocks.get(zone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    clocks.set(zone, clock);
  }
  const p = Object.fromEntries(clock.formatToParts(ms).map(part => [part.type, part.value]));
  return { date: p.year + '-' + p.month + '-' + p.day, time: p.hour + ':' + p.minute };
}

// Resolve a wall time without using the machine timezone. During a spring gap,
// retain the minutes and move forward by the gap rather than dropping the task.
export function wallTime(date: string, time: string, zone = 'UTC') {
  const target = Date.parse(date + 'T' + time + ':00Z');
  let guess = target;
  for (let step = 0; step < 3; step++) {
    const p = localParts(guess, zone);
    const diff = target - Date.parse(p.date + 'T' + p.time + ':00Z');
    if (!diff) break;
    if (step === 2) return Math.max(guess, guess + diff);
    guess += diff;
  }
  return guess;
}

export function nextDate(date: string, rule?: string) {
  if (!rule || !['daily', 'weekdays', 'weekly'].includes(rule)) return null;
  const day = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(day.getTime())) return null;
  day.setUTCDate(day.getUTCDate() + (rule === 'weekly' ? 7 : 1));
  while (rule === 'weekdays' && [0, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

export function nextOccurrence(task: ScheduledTask, id: string, now: number) {
  if (task.deleted_at || task.deletedAt || task.nextOccurrenceId) return null;
  const zone = task.timeZone || 'UTC';
  let date = nextDate(task.taskDate, task.repeatRule);
  if (!date) return null;
  const today = localParts(now, zone).date;
  // Skip historical dates after an outage instead of creating months of stale work.
  while (date < today) date = nextDate(date, task.repeatRule)!;
  const time = task.startAt ? localParts(Date.parse(task.startAt), zone).time : '09:00';
  const start = wallTime(date, time, zone);
  const reminders = (task.reminders || []).map((r) => {
    const at = r.minutesBefore < 0
      ? wallTime(date, r.customRemindAt || localParts(Date.parse(r.remindAt), zone).time, zone)
      : start - r.minutesBefore * 60000;
    return { ...r, remindAt: new Date(at).toISOString(), sent: false, seen: false, status: 'scheduled', snoozedUntil: null };
  });
  const seriesId = task.seriesId || id;
  return {
    id: seriesId + '_' + date, seriesId, taskDate: date,
    startAt: task.startAt ? new Date(start).toISOString() : null,
    reminders,
    readyAt: Math.min(wallTime(date, '00:00', zone), ...reminders.map(r => Date.parse(r.remindAt))),
  };
}

export function reminderJobs(task: ScheduledTask, members: string[]) {
  if (task.status === 'done' || task.deletedAt || task.deleted_at) return [];
  return (task.reminders || []).flatMap(reminder => members.flatMap(uid => {
    if (reminder.targetUserId !== uid && reminder.targetUserId !== 'both'
        && !(reminder.alsoRemindCreator && task.createdBy === uid)) return [];
    const snooze = task.reminderSnoozes?.[uid]?.[reminder.id] || reminder.snoozedUntil;
    const due = Date.parse(snooze || reminder.remindAt);
    if (!Number.isFinite(due) || (!snooze && reminder.sent)) return [];
    return [{ uid, due, reminder }];
  }));
}

export function afterQuietHours(now: number, zone: string, start = '23:00', end = '07:00') {
  const p = localParts(now, zone);
  const quiet = start > end ? p.time >= start || p.time < end : p.time >= start && p.time < end;
  if (!quiet) return now;
  return wallTime(p.time >= end ? nextDate(p.date, 'daily')! : p.date, end, zone);
}

