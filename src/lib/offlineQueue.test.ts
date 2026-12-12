import { it, expect, vi } from 'vitest';
import { OfflineQueue, offlineQueue } from './offlineQueue';

it('keeps mutations until an executor confirms delivery, including after exceptions', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('localStorage', { setItem: vi.fn() });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    offlineQueue.enqueue({ type: 'task_insert', clientId: 'first', payload: {} });
    offlineQueue.enqueue({ type: 'task_delete', clientId: 'second', payload: {} });
    await offlineQueue.replay();
    expect(offlineQueue.getQueueLength()).toBe(2);
    await offlineQueue.replay(async () => false);
    expect(offlineQueue.getQueueLength()).toBe(2);
    await offlineQueue.replay(async () => { throw Error('disconnected'); });
    expect(offlineQueue.getQueueLength()).toBe(2);
    const ids: string[] = [];
    await offlineQueue.replay(async item => { ids.push(item.clientId); return true; });
    expect(ids).toEqual(['first', 'second']);
    expect(offlineQueue.getQueueLength()).toBe(0);
  } finally {
    warn.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('persists offline notifications once per scope and replays after reconnect', async () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: data.get.bind(data), setItem: data.set.bind(data) });
  vi.stubGlobal('navigator', { onLine: false });
  try {
    const q = new OfflineQueue('a');
    for (const clientId of ['one', 'one', 'two']) q.enqueue({ clientId, type: 'notification', payload: {} });
    await q.replay(async () => true);
    expect(new OfflineQueue('b').getQueueLength()).toBe(0);
    vi.stubGlobal('navigator', { onLine: true });
    const ids: string[] = [];
    await new OfflineQueue('a').replay(async item => { ids.push(item.clientId); return true; });
    expect(ids).toEqual(['one', 'two']);
    expect(new OfflineQueue('a').getQueueLength()).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
