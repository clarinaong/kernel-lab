import { inspectRecord } from './records';
import type { SavedRecord } from './records';

export const DATABASE_NAME = 'kernellab-experiments';
export const DATABASE_VERSION = 1;
export const STORE_NAME = 'experiments';
export type SavedEntry = {
  key: IDBValidKey;
  record?: SavedRecord;
  error?: string;
};
export function storageMessage(error: unknown): string {
  const name =
    error && typeof error === 'object' && 'name' in error ? error.name : '';
  if (name === 'VersionError')
    return 'The local database schema is newer than this application supports. Existing data has been kept.';
  if (name === 'QuotaExceededError')
    return 'Browser storage is full. Free space and retry; existing records have been kept.';
  if (name === 'SecurityError' || name === 'InvalidStateError')
    return 'Local storage is unavailable in this browser or site context.';
  return error instanceof Error
    ? error.message
    : 'Local storage failed. Retry the operation.';
}
export class ExperimentStorage {
  constructor(
    private readonly factory: () => IDBFactory | undefined = () =>
      globalThis.indexedDB,
  ) {}
  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      let factory: IDBFactory | undefined;
      try {
        factory = this.factory();
      } catch (error) {
        reject(error);
        return;
      }
      if (!factory) {
        reject(
          new Error(
            'Local storage is unavailable: IndexedDB is not supported.',
          ),
        );
        return;
      }
      let request: IDBOpenDBRequest;
      try {
        request = factory.open(DATABASE_NAME, DATABASE_VERSION);
      } catch (error) {
        reject(error);
        return;
      }
      let blocked = false;
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME))
          request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
      };
      request.onblocked = () => {
        blocked = true;
        reject(
          new Error(
            'Local storage upgrade is blocked. Close other KernelLab tabs and retry.',
          ),
        );
      };
      request.onerror = () =>
        reject(request.error ?? new Error('Could not open local storage.'));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        if (blocked) db.close();
        else resolve(db);
      };
    });
  }
  private async transaction<T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore, result: (value: T) => void) => void,
  ): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      let tx: IDBTransaction;
      let value: T;
      try {
        tx = db.transaction(STORE_NAME, mode);
      } catch (error) {
        db.close();
        reject(error);
        return;
      }
      tx.oncomplete = () => {
        db.close();
        resolve(value);
      };
      tx.onabort = () => {
        db.close();
        reject(
          tx.error ??
            new Error(
              'Local storage transaction was aborted. Existing records have been kept.',
            ),
        );
      };
      tx.onerror = () => {
        /* The abort event owns failure and connection cleanup. */
      };
      try {
        action(tx.objectStore(STORE_NAME), (result) => {
          value = result;
        });
      } catch (error) {
        try {
          tx.abort();
        } catch {
          /* The transaction may already be inactive. */
        }
        db.close();
        reject(error);
      }
    });
  }
  async save(record: SavedRecord): Promise<void> {
    const copy = structuredClone(record);
    const checked = inspectRecord(copy);
    if (!checked.record) throw new Error(checked.error);
    await this.transaction<void>('readwrite', (store, done) => {
      // Add never overwrites an existing record, even if IDs collide.
      store.add(copy).onsuccess = () => done(undefined);
    });
  }
  async list(): Promise<SavedEntry[]> {
    const entries = await this.transaction<SavedEntry[]>(
      'readonly',
      (store, done) => {
        const entries: SavedEntry[] = [];
        const cursor = store.openCursor();
        cursor.onsuccess = () => {
          const item = cursor.result;
          if (!item) {
            done(entries);
            return;
          }
          const checked = inspectRecord(item.value);
          entries.push(
            checked.record && checked.record.id !== item.primaryKey
              ? {
                  key: item.primaryKey,
                  error: 'Corrupt record identity. This record can be deleted.',
                }
              : { key: item.primaryKey, ...checked },
          );
          item.continue();
        };
      },
    );
    return entries.sort((a, b) => {
      const date = (b.record?.createdAt ?? '').localeCompare(
        a.record?.createdAt ?? '',
      );
      return date || this.factory()!.cmp(a.key, b.key);
    });
  }
  async delete(key: IDBValidKey): Promise<void> {
    await this.transaction<void>('readwrite', (store, done) => {
      store.delete(key).onsuccess = () => done(undefined);
    });
  }
}
