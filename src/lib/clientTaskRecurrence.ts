import { collection, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';
import { nextOccurrence } from '../../functions/src/taskSchedule';

/**
 * Generate a due repeat once across all running clients using normal Firestore
 * reads/writes. Nothing is scheduled when every client is closed.
 */
export async function advanceDueTaskOccurrence(coupleId: string, sourceId: string, now: number) {
  const tasks = collection(db, 'couples', coupleId, 'tasks');
  const source = doc(tasks, sourceId);
  return runTransaction(db, async tx => {
    const snapshot = await tx.get(source);
    const task = snapshot.data();
    if (!task) return false;
    const next = nextOccurrence({
      ...task,
      taskDate: task.taskDate ?? task.task_date,
      timeZone: task.timeZone || 'UTC',
      status: task.status || 'todo',
      createdBy: task.createdBy ?? task.created_by,
      assignedTo: task.assignedTo ?? task.assigned_to,
    }, sourceId, now);
    if (!next || next.readyAt > now) return false;

    const child = doc(tasks, next.id);
    const existing = await tx.get(child);
    if (!existing.exists()) {
      const timestamp = serverTimestamp();
      tx.set(child, {
        ...task,
        seriesId: next.seriesId,
        taskDate: next.taskDate,
        task_date: next.taskDate,
        startAt: next.startAt,
        reminders: next.reminders,
        status: 'todo',
        completedAt: null, completedBy: null,
        completed_at: null, completed_by: null,
        snoozedUntil: null, reminderSnoozes: {}, lastNudgedAt: null,
        nextOccurrenceId: null,
        createdAt: timestamp, updatedAt: timestamp,
      });
    }
    tx.update(source, { nextOccurrenceId: next.id });
    return true;
  });
}
