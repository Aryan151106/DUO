import { describe, expect, it, vi, beforeEach } from 'vitest';
import { useTaskStore } from './tasksStore';

const fake = vi.hoisted(() => ({
  notify: vi.fn(),
  save: vi.fn(),
  receive: null as null | ((snapshot: unknown) => void),
}));
vi.mock('./firebase', () => ({ db: {} }));
vi.mock('./store', () => ({
  useAuthStore: { getState: () => ({ currentUser: { id: 'me', displayName: 'Me' }, partnerUser: { id: 'you' } }) },
}));
vi.mock('./notifications', () => ({
  useNotificationStore: { getState: () => ({ sendNotification: fake.notify }) },
}));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(), collection: vi.fn(), query: vi.fn(), orderBy: vi.fn(), serverTimestamp: vi.fn(),
  onSnapshot: (_query: unknown, callback: typeof fake.receive) => {
    fake.receive = callback;
    return () => {};
  },
  addDoc: fake.save, updateDoc: fake.save, deleteDoc: fake.save,
}));

const store = useTaskStore.getState;
const task = {
  couple_id: 'pair', assigned_to: 'me', created_by: 'me',
  title: 'Read', task_date: '2026-10-11', status: 'todo' as const,
};
function add(id: string, fields: object) {
  fake.receive?.({ docChanges: () => [{ type: 'added', doc: { id, data: () => fields } }] });
}
describe('Task write and snapshot reconciliation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store().initSubscription('pair', 'me');
    fake.save.mockImplementation(async (_ref, data) => {
      add('saved', data);
      return { id: 'saved' };
    });
  });

  it('keeps one row on local echo and acknowledgement without notifying for self', async () => {
    await store().createTask('pair', task);
    add('saved', task);
    expect(store().tasks.map(t => t.id)).toEqual(['saved']);
    expect(fake.notify).not.toHaveBeenCalled();
  });
  it('notifies once after a partner assignment', async () => {
    await store().createTask('pair', { ...task, assigned_to: 'you' });
    expect(fake.notify).toHaveBeenCalledTimes(1);
  });
  it('respects the notification opt-out on a partner task', async () => {
    await store().createTask('pair', { ...task, assigned_to: 'you' }, false);
    expect(fake.notify).not.toHaveBeenCalled();
  });
  it('preserves concurrent changes when the write fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      add('a', { ...task, assigned_to: 'you' });
      fake.save.mockImplementationOnce(async () => {
        add('b', task);
        throw Error('offline');
      });
      await expect(store().updateTask('pair', 'a', { status: 'done' })).rejects.toThrow('offline');
      expect(store().tasks.map(t => t.id).sort()).toEqual(['a', 'b']);
      expect(fake.notify).not.toHaveBeenCalled();
    } finally { log.mockRestore(); }
  });
  it('clears the previous list when switching pairs', () => {
    add('a', task);
    store().initSubscription('another', 'me');
    expect(store().tasks).toEqual([]);
  });
});
