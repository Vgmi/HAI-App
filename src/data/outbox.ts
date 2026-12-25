import { RECONNECT_SEND_INTERVAL_MS } from '../config';
import type {
  NotificationSettingsPatch,
  PrivacySettingsPatch,
  SendMessageRequest,
} from '../types';

export type OutboxItemKind = 'message' | 'approval' | 'setting';

export type OutboxMessagePayload = {
  chatId: string;
  request: SendMessageRequest;
  previewText?: string;
};

export type OutboxApprovalPayload = {
  approvalId: string;
  decision: 'approve' | 'always' | 'dismiss' | 'approved' | 'rejected';
};

export type OutboxSettingPayload =
  | { kind: 'privacy'; patch: PrivacySettingsPatch }
  | { kind: 'notifications'; patch: NotificationSettingsPatch };

export type OutboxItem =
  | {
      clientId: string;
      kind: 'message';
      createdAtMs: number;
      attempts: number;
      status: 'queued' | 'sending';
      payload: OutboxMessagePayload;
    }
  | {
      clientId: string;
      kind: 'approval';
      createdAtMs: number;
      attempts: number;
      status: 'queued' | 'sending';
      payload: OutboxApprovalPayload;
    }
  | {
      clientId: string;
      kind: 'setting';
      createdAtMs: number;
      attempts: number;
      status: 'queued' | 'sending';
      payload: OutboxSettingPayload;
    };

export type OutboxDeliveryResult =
  | { status: 'sent' }
  | { status: 'retry'; reason?: string }
  | { status: 'drop'; reason?: string };

export interface OutboxStorageAdapter {
  getAll(): Promise<OutboxItem[]>;
  put(item: OutboxItem): Promise<void>;
  delete(clientId: string): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = 'hai-outbox-db';
const DB_VERSION = 1;
const STORE_NAME = 'items';

export function createMemoryOutboxStorage(): OutboxStorageAdapter {
  const map = new Map<string, OutboxItem>();
  return {
    async getAll() {
      return Array.from(map.values()).sort((a, b) => a.createdAtMs - b.createdAtMs);
    },
    async put(item) {
      map.set(item.clientId, item);
    },
    async delete(clientId) {
      map.delete(clientId);
    },
    async clear() {
      map.clear();
    },
  };
}

function createIndexedDbOutboxStorage(): OutboxStorageAdapter {
  const fallback = createMemoryOutboxStorage();
  let useFallback = typeof indexedDB === 'undefined';
  let dbPromise: Promise<IDBDatabase> | null = null;

  function openDb(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'clientId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
      } catch (err) {
        reject(err);
      }
    });
    return dbPromise;
  }

  async function withStore<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
    fallbackFn: () => Promise<T>
  ): Promise<T> {
    if (useFallback) return fallbackFn();
    try {
      const db = await openDb();
      return await new Promise<T>((resolve, reject) => {
        try {
          const tx = db.transaction(STORE_NAME, mode);
          const store = tx.objectStore(STORE_NAME);
          const req = run(store);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
        } catch (err) {
          reject(err);
        }
      });
    } catch {
      useFallback = true;
      return fallbackFn();
    }
  }

  return {
    async getAll() {
      const items = await withStore<OutboxItem[]>(
        'readonly',
        (store) => store.getAll() as IDBRequest<OutboxItem[]>,
        () => fallback.getAll()
      );
      return [...items].sort((a, b) => a.createdAtMs - b.createdAtMs);
    },
    async put(item) {
      await withStore<IDBValidKey>(
        'readwrite',
        (store) => store.put(item),
        async () => {
          await fallback.put(item);
          return item.clientId;
        }
      );
    },
    async delete(clientId) {
      await withStore<undefined>(
        'readwrite',
        (store) => store.delete(clientId) as IDBRequest<undefined>,
        async () => {
          await fallback.delete(clientId);
          return undefined;
        }
      );
    },
    async clear() {
      await withStore<undefined>(
        'readwrite',
        (store) => store.clear() as IDBRequest<undefined>,
        async () => {
          await fallback.clear();
          return undefined;
        }
      );
    },
  };
}

export function generateClientId(prefix = 'cid'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  }
  const rand = Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export interface OutboxControllerOptions {
  storage?: OutboxStorageAdapter;
  intervalMs?: number;
  nowFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
  isOnlineFn?: () => boolean;
}

export type OutboxListener = (items: OutboxItem[]) => void;

export class OutboxController {
  private readonly storage: OutboxStorageAdapter;
  private readonly intervalMs: number;
  private readonly nowFn: () => number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly isOnlineFn: () => boolean;
  private readonly listeners = new Set<OutboxListener>();
  private draining = false;
  private lastSendAtMs = 0;

  constructor(options: OutboxControllerOptions = {}) {
    this.storage = options.storage ?? createIndexedDbOutboxStorage();
    this.intervalMs = options.intervalMs ?? RECONNECT_SEND_INTERVAL_MS;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.sleepFn =
      options.sleepFn ??
      ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.isOnlineFn =
      options.isOnlineFn ??
      (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  }

  subscribe(listener: OutboxListener): () => void {
    this.listeners.add(listener);
    void this.list().then((items) => {
      if (this.listeners.has(listener)) listener(items);
    });
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async emit(): Promise<OutboxItem[]> {
    const items = await this.storage.getAll();
    for (const listener of this.listeners) {
      try {
        listener(items);
      } catch {
        // Ignore subscriber errors
      }
    }
    return items;
  }

  async list(): Promise<OutboxItem[]> {
    try {
      return await this.storage.getAll();
    } catch {
      return [];
    }
  }

  async enqueueMessage(payload: OutboxMessagePayload): Promise<OutboxItem> {
    const clientId = payload.request.clientId || generateClientId('msg');
    const item: OutboxItem = {
      clientId,
      kind: 'message',
      createdAtMs: this.nowFn(),
      attempts: 0,
      status: 'queued',
      payload: {
        ...payload,
        request: {
          ...payload.request,
          clientId,
        },
      },
    };
    await this.storage.put(item);
    await this.emit();
    return item;
  }

  async enqueueApproval(payload: OutboxApprovalPayload, clientId?: string): Promise<OutboxItem> {
    const id = clientId || generateClientId('apr');
    const item: OutboxItem = {
      clientId: id,
      kind: 'approval',
      createdAtMs: this.nowFn(),
      attempts: 0,
      status: 'queued',
      payload,
    };
    await this.storage.put(item);
    await this.emit();
    return item;
  }

  async enqueueSetting(payload: OutboxSettingPayload, clientId?: string): Promise<OutboxItem> {
    const id = clientId || generateClientId('set');
    const item: OutboxItem = {
      clientId: id,
      kind: 'setting',
      createdAtMs: this.nowFn(),
      attempts: 0,
      status: 'queued',
      payload,
    };
    await this.storage.put(item);
    await this.emit();
    return item;
  }

  async remove(clientId: string): Promise<void> {
    await this.storage.delete(clientId);
    await this.emit();
  }

  async clear(): Promise<void> {
    await this.storage.clear();
    await this.emit();
  }

  /**
   * Drains queued items sequentially while respecting at most 1 send per intervalMs
   * (RECONNECT_SEND_INTERVAL_MS = 1000ms) after connection returns.
   */
  async flush(
    deliver: (item: OutboxItem) => Promise<OutboxDeliveryResult>
  ): Promise<{ sent: string[]; dropped: string[]; remaining: number }> {
    if (this.draining) {
      const remaining = (await this.list()).length;
      return { sent: [], dropped: [], remaining };
    }
    if (!this.isOnlineFn()) {
      const remaining = (await this.list()).length;
      return { sent: [], dropped: [], remaining };
    }

    this.draining = true;
    const sent: string[] = [];
    const dropped: string[] = [];

    try {
      while (this.isOnlineFn()) {
        const items = await this.storage.getAll();
        if (items.length === 0) break;

        const next = items[0];

        if (this.lastSendAtMs > 0) {
          const elapsed = this.nowFn() - this.lastSendAtMs;
          if (elapsed < this.intervalMs) {
            await this.sleepFn(this.intervalMs - elapsed);
          }
        }

        if (!this.isOnlineFn()) break;

        const sendingItem: OutboxItem = {
          ...next,
          attempts: next.attempts + 1,
          status: 'sending',
        };
        await this.storage.put(sendingItem);
        await this.emit();

        this.lastSendAtMs = this.nowFn();

        let result: OutboxDeliveryResult;
        try {
          result = await deliver(sendingItem);
        } catch {
          result = { status: 'retry', reason: 'network_error' };
        }

        if (result.status === 'sent') {
          await this.storage.delete(sendingItem.clientId);
          sent.push(sendingItem.clientId);
          await this.emit();
        } else if (result.status === 'drop') {
          await this.storage.delete(sendingItem.clientId);
          dropped.push(sendingItem.clientId);
          await this.emit();
        } else {
          await this.storage.put({ ...sendingItem, status: 'queued' });
          await this.emit();
          break;
        }
      }
    } finally {
      this.draining = false;
    }

    const remaining = (await this.list()).length;
    return { sent, dropped, remaining };
  }
}

export const outbox = new OutboxController();
