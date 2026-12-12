import { afterQuietHours, nextOccurrence, wallTime } from '../../functions/src/taskSchedule';
/**
 * Task Reminders & Partner Notification Engine for Duo.
 * Supports relative offsets, custom times, Quiet Hours, Snooze 10m,
 * Done action, deduplication, and service worker push triggers.
 */
import { create } from 'zustand';
import type { TaskItem } from './dataStore';
import { soundManager } from './sound';
import { isInQuietHours } from './time';

export interface TaskReminder {
  id: string;
  minutesBefore: number; // 0, 5, 15, 30, 60, 1440, etc. -1 for custom
  customRemindAt?: string;
  remindAt: string; // ISO UTC string
  targetUserId: string; // partner ID or 'both'
  alsoRemindCreator?: boolean;
  personalMessage?: string;
  sent?: boolean;
  seen?: boolean;
  snoozedUntil?: string | null;
  status?: 'scheduled' | 'sent' | 'seen' | 'snoozed' | 'done';
}

export interface ActiveTaskBanner {
  id: string;
  taskId: string;
  title: string;
  timeText: string;
  senderName: string;
  personalMessage?: string;
  priority?: 'normal' | 'important' | 'urgent';
}

interface TaskReminderStore {
  activeBanner: ActiveTaskBanner | null;
  pending: ActiveTaskBanner[];
  dismissBanner: () => void;
  triggerBanner: (banner: ActiveTaskBanner) => void;
  // Nudge cooldowns (10 min cooldown per task)
  lastNudgeTimes: Record<string, number>;
  recordNudge: (taskId: string) => void;
}

export const useTaskReminderStore = create<TaskReminderStore>((set) => ({
  activeBanner: null,
  pending: [],
  dismissBanner: () => set(({ pending }) => ({ activeBanner: pending[0] ?? null, pending: pending.slice(1) })),
  triggerBanner: (banner) => set(({ activeBanner, pending }) =>
    activeBanner ? { pending: [...pending, banner] } : { activeBanner: banner }),
  lastNudgeTimes: {},
  recordNudge: (taskId) =>
    set((state) => ({
      lastNudgeTimes: { ...state.lastNudgeTimes, [taskId]: Date.now() },
    })),
}));

/**
 * 10-minute cooldown in ms
 */
export const NUDGE_COOLDOWN_MS = 10 * 60 * 1000;

export function getNudgeRemainingSeconds(taskId: string): number {
  const last = useTaskReminderStore.getState().lastNudgeTimes[taskId] || 0;
  const elapsed = Date.now() - last;
  if (elapsed >= NUDGE_COOLDOWN_MS) return 0;
  return Math.ceil((NUDGE_COOLDOWN_MS - elapsed) / 1000);
}

/**
 * Build reminder schedule list for a task.
 */
export function buildTaskReminders(
  startAt: string | null | undefined,
  taskDate: string,
  minutesList: number[],
  targetUserId: string,
  alsoRemindCreator?: boolean,
  personalMessage?: string,
  customTimeString?: string,
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone
): TaskReminder[] {
  const result: TaskReminder[] = [];

  for (const minutes of minutesList) {
    let remindAtDate: Date;

    if (!startAt) {
      // For tasks without start time ("Anytime"), schedule relative to custom time or 9:00 AM on taskDate
      remindAtDate = new Date(wallTime(taskDate, '09:00', zone) - minutes * 60000);
    } else {
      remindAtDate = new Date(new Date(startAt).getTime() - minutes * 60000);
    }

    result.push({
      id: `taskrem-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      minutesBefore: minutes,
      remindAt: remindAtDate.toISOString(),
      targetUserId,
      alsoRemindCreator,
      personalMessage: personalMessage?.trim() || undefined,
      sent: false,
      status: 'scheduled',
    });
  }

  // If a custom reminder time was provided
  if (customTimeString && !minutesList.includes(-1)) {
    const customDate = new Date(wallTime(taskDate, customTimeString, zone));
    result.push({
      id: `taskrem-custom-${Date.now()}`,
      minutesBefore: -1,
      customRemindAt: customTimeString,
      remindAt: customDate.toISOString(),
      targetUserId,
      alsoRemindCreator,
      personalMessage: personalMessage?.trim() || undefined,
      sent: false,
      status: 'scheduled',
    });
  }

  // Cap at 3 reminders per task
  return result.slice(0, 3);
}

/**
 * Deduplication cache of fired reminders in this session
 */
const deferred = new Set<string>();
const sentTaskReminderIds = new Set<string>();

/** A free-plan system notification is created by the running app, not by a cloud scheduler. */
export async function showLocalTaskNotification(title: string, body: string, tag: string) {
  if (typeof window === 'undefined' || typeof Notification === 'undefined' ||
      Notification.permission !== 'granted') return;
  const options = { body, tag, icon: '/pwa-192x192.png', badge: '/logo.svg' };
  try {
    const registration = typeof navigator !== 'undefined' && navigator.serviceWorker?.controller
      ? await navigator.serviceWorker.getRegistration()
      : undefined;
    if (registration?.active) {
      await registration.showNotification(title, options);
    } else {
      new Notification(title, options);
    }
  } catch (error) {
    console.warn('Could not show the device task notification:', error);
  }
}

/**
 * Checks reminders and shows banners and local notifications while DUO is running.
 */
export function checkAndFireDueTaskReminders(
  tasks: TaskItem[],
  currentUserId: string,
  userTimezone: string,
  now: Date,
  quietHoursStart: string = '23:00',
  quietHoursEnd: string = '07:00',
  partnerName: string = 'Your partner',
  onTaskUpdated?: (updatedTask: TaskItem) => void
) {
  const nowMs = now.getTime();
  const isQuiet = isInQuietHours(quietHoursStart, quietHoursEnd, userTimezone, now);

  for (const task of tasks) {
    // Never remind for completed or deleted tasks
    if (task.status === 'done' || task.deleted_at || !task.reminders) continue;

    let modified = false;

    for (const reminder of task.reminders) {
      const snooze = task.reminderSnoozes?.[currentUserId]?.[reminder.id] ?? reminder.snoozedUntil;
      const due = snooze ?? reminder.remindAt;
      const occurrence = JSON.stringify([task.couple_id, task.id, currentUserId, reminder.id, due]);
      if ((!snooze && reminder.sent) || sentTaskReminderIds.has(occurrence)) continue;
      const remindAtMs = Date.parse(due);
      if (!Number.isFinite(remindAtMs)) continue;
      const eligibleAt = task.priority === 'urgent' ? remindAtMs
        : afterQuietHours(remindAtMs, userTimezone, quietHoursStart, quietHoursEnd);
      if (remindAtMs <= nowMs &&
          (nowMs - remindAtMs < 600000 ||
           (eligibleAt <= nowMs && nowMs - eligibleAt < 600000) ||
           deferred.has(occurrence))) {
        // Target check: is this reminder for the current user?
        const isTarget =
          reminder.targetUserId === currentUserId ||
          reminder.targetUserId === 'both' ||
          (reminder.alsoRemindCreator && task.created_by === currentUserId);

        if (!isTarget) continue;

        if (isQuiet && task.priority !== 'urgent') {
          deferred.add(occurrence);
          continue;
        }
        deferred.delete(occurrence);
        sentTaskReminderIds.add(occurrence);
        reminder.sent = true;
        reminder.status = 'sent';
        modified = true;

        const timeText = task.startAt
          ? new Intl.DateTimeFormat(undefined, {
              timeZone: userTimezone,
              hour: 'numeric',
              minute: '2-digit',
            }).format(new Date(task.startAt))
          : 'Today';

        const senderDisplayName =
          task.created_by === currentUserId ? 'You' : partnerName;

        // 1. Play chime if audio is supported
        if (typeof window !== 'undefined' && (typeof AudioContext !== 'undefined' || typeof (window as any).webkitAudioContext !== 'undefined')) {
          try {
            soundManager.playGentleChime();
          } catch {
            // Ignored in test environment
          }
        }

        // 2. Show in-app banner
        useTaskReminderStore.getState().triggerBanner({
          id: reminder.id,
          taskId: task.id,
          title: task.title,
          timeText,
          senderName: senderDisplayName,
          personalMessage: reminder.personalMessage,
          priority: task.priority,
        });

        void showLocalTaskNotification(
          `Task from ${senderDisplayName}`,
          reminder.personalMessage ? `${task.title} • ${reminder.personalMessage}` : task.title,
          occurrence,
        );
      }
    }

    if (modified && onTaskUpdated) {
      onTaskUpdated(task);
    }
  }
}

// Demo data has no backend trigger. Use the same schedule as the worker and
// record the successor on the source so deleted occurrences never regenerate.
export function advanceDemoTasks(tasks: TaskItem[], now: number): TaskItem[] {
  const nextTasks: TaskItem[] = [];
  const updated = tasks.map(task => {
    if (!task.repeatRule || task.repeatRule === 'once' || task.deleted_at) return task;
    const next = nextOccurrence({
      ...task, taskDate: task.task_date, createdBy: task.created_by, assignedTo: task.assigned_to,
    }, task.id, now);
    if (!next || next.readyAt > now) return task;
    if (!tasks.some(item => item.id === next.id)) nextTasks.push({
      ...task, id: next.id, seriesId: next.seriesId, task_date: next.taskDate,
      startAt: next.startAt, status: 'todo', completed_at: null, completed_by: null,
      lastNudgedAt: null, reminderSnoozes: {}, snoozedUntil: null,
      reminders: next.reminders.map(r => ({ ...r, status: 'scheduled' as const })),
      updated_at: new Date(now).toISOString(),
    });
    return { ...task, nextOccurrenceId: next.id };
  });
  return updated.some((task, index) => task !== tasks[index]) ? [...nextTasks, ...updated] : tasks;
}
