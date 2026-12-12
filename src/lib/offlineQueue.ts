// Offline Queue Manager with local persistence and idempotency
export interface QueuedMutation {
  id: string;
  clientId: string;
  type: 'notification' | 'task_insert' | 'task_update' | 'task_delete' | 'message_send';
  payload: any;
  createdAt: number;
}

const STORAGE_KEY = 'duo_offline_mutation_queue_v1';

export class OfflineQueue {
  private readonly key: string;
  private queue: QueuedMutation[] = [];
  private isProcessing: boolean = false;

  constructor(privateKey = STORAGE_KEY) {
    this.key = privateKey;
    this.loadFromStorage();

  }

  private loadFromStorage() {
    try {
      const raw = localStorage.getItem(this.key);
      if (raw) {
        const rows = JSON.parse(raw);
        if (Array.isArray(rows)) this.queue = rows.filter(item => item?.clientId);
      }
    } catch {
      this.queue = [];
    }
  }

  private saveToStorage() {
    try {
      localStorage.setItem(this.key, JSON.stringify(this.queue));
    } catch (e) {
      console.warn('Failed to save offline queue:', e);
    }
  }

  public enqueue(item: Omit<QueuedMutation, 'id' | 'createdAt'>): QueuedMutation {
    const existing = this.queue.find(entry => entry.clientId === item.clientId);
    if (existing) return existing;
    const mutation: QueuedMutation = {
      ...item,
      id: `queue-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      createdAt: Date.now(),
    };
    this.queue.push(mutation);
    this.saveToStorage();


    return mutation;
  }

  public reload() {
    if (!this.isProcessing) this.loadFromStorage();
  }

  public getQueueLength(): number {
    return this.queue.length;
  }

  public async replay(executor?: (item: QueuedMutation) => Promise<boolean>) {
    if (!executor || this.isProcessing || this.queue.length === 0 || !navigator.onLine) return;
    this.isProcessing = true;

    try {
      while (this.queue.length > 0) {
        const item = this.queue[0];
        try {
          if (!await executor(item)) break;
        } catch (error) {
          console.warn('Offline mutation retained for retry:', error);
          break;
        }

        this.queue.shift();
        this.saveToStorage();
      }
    } finally {
      this.isProcessing = false;
    }
  }
}

export const offlineQueue = new OfflineQueue();
