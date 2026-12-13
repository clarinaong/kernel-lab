import { expect, test, vi } from 'vitest';
import { ExperimentStorage } from '../src/saved/storage';
import { createSavedRecord } from '../src/saved/records';
import { createExperimentStore } from '../src/experiments/store';

function harness() {
  type Request = {
    onsuccess?: () => void;
    onerror?: () => void;
    onblocked?: () => void;
    onupgradeneeded?: () => void;
    result?: unknown;
    error?: Error;
  };
  const opening: Request = {};
  const request: Request = {};
  const tx = {
    oncomplete: undefined as (() => void) | undefined,
    onabort: undefined as (() => void) | undefined,
    onerror: undefined as (() => void) | undefined,
    error: null as Error | null,
    abort: vi.fn(),
    objectStore: vi.fn(),
  };
  const objectStore = {
    add: vi.fn().mockReturnValue(request),
    delete: vi.fn().mockReturnValue(request),
    openCursor: vi.fn().mockReturnValue(request),
  };
  tx.objectStore.mockReturnValue(objectStore);
  const db = {
    close: vi.fn(),
    transaction: vi.fn().mockReturnValue(tx),
    onversionchange: undefined as (() => void) | undefined,
    objectStoreNames: { contains: vi.fn().mockReturnValue(false) },
    createObjectStore: vi.fn(),
  };
  opening.result = db;
  const factory = {
    open: vi.fn().mockReturnValue(opening),
    cmp: (a: string, b: string) => a.localeCompare(b),
  };
  return {
    storage: new ExperimentStorage(() => factory as unknown as IDBFactory),
    opening,
    request,
    tx,
    objectStore,
    db,
    factory,
  };
}
async function saved() {
  const store = createExperimentStore();
  await store.getState().run({
    executeCpu: vi.fn().mockResolvedValue({
      status: 'failed',
      error: { type: 'executionLimitExceeded' },
    }),
    executeMemory: vi.fn(),
    cancelExecutions: vi.fn(),
  });
  return createSavedRecord(store.getState(), 'Run');
}
async function opened(h: ReturnType<typeof harness>) {
  h.opening.onsuccess?.();
  await Promise.resolve();
}
test('add request success is insufficient; only transaction completion confirms a save', async () => {
  const h = harness();
  const record = await saved();
  let finished = false;
  const pending = h.storage.save(record).then(() => {
    finished = true;
  });
  await opened(h);
  expect(h.objectStore.add).toHaveBeenCalledOnce();
  const copy = h.objectStore.add.mock.calls[0][0];
  expect(copy).not.toBe(record);
  expect(copy).toEqual(record);
  h.request.onsuccess?.();
  await Promise.resolve();
  expect(finished).toBe(false);
  h.tx.oncomplete?.();
  await pending;
  expect(finished).toBe(true);
  expect(h.db.close).toHaveBeenCalledOnce();
});
test('an abort after request success rejects the operation and closes the connection', async () => {
  const h = harness();
  const pending = h.storage.delete('id');
  const assertion = expect(pending).rejects.toThrow('aborted');
  await opened(h);
  h.request.onsuccess?.();
  h.tx.onabort?.();
  await assertion;
  expect(h.db.close).toHaveBeenCalledOnce();
});
test('open errors, synchronous security failures, blocked upgrades, late success, and version changes are handled', async () => {
  const h = harness();
  const blocked = h.storage.list();
  const rejected = expect(blocked).rejects.toThrow('blocked');
  h.opening.onblocked?.();
  await rejected;
  h.opening.onsuccess?.();
  expect(h.db.close).toHaveBeenCalledOnce();
  const e = harness();
  const failed = e.storage.list();
  const failure = expect(failed).rejects.toThrow('open failed');
  e.opening.error = new Error('open failed');
  e.opening.onerror?.();
  await failure;
  const denied = new ExperimentStorage(() => {
    throw new DOMException('denied', 'SecurityError');
  });
  await expect(denied.list()).rejects.toThrow('denied');
  const v = harness();
  const deletion = v.storage.delete('id');
  await opened(v);
  v.db.onversionchange?.();
  expect(v.db.close).toHaveBeenCalledOnce();
  v.tx.oncomplete?.();
  await deletion;
});
test('transaction creation and request exceptions close connections and reject', async () => {
  const h = harness();
  h.db.transaction.mockImplementation(() => {
    throw new Error('transaction denied');
  });
  const pending = h.storage.delete('id');
  const assertion = expect(pending).rejects.toThrow('transaction denied');
  await opened(h);
  await assertion;
  expect(h.db.close).toHaveBeenCalledOnce();
  const q = harness();
  q.objectStore.delete.mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  const operation = q.storage.delete('id');
  const rejects = expect(operation).rejects.toThrow('full');
  await opened(q);
  await rejects;
  expect(q.tx.abort).toHaveBeenCalledOnce();
  expect(q.db.close).toHaveBeenCalledOnce();
});
test('cursor validates records individually and orders newest first with a stable key tie-break', async () => {
  const h = harness();
  const original = await saved();
  const old = {
    ...original,
    id: 'old',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  };
  const a = { ...original, id: 'a' };
  const b = { ...original, id: 'b' };
  const all = [old, b, { id: 'corrupt', formatVersion: 9 }, a];
  const pending = h.storage.list();
  await opened(h);
  let index = 0;
  function advance() {
    const value = all[index++];
    h.request.result = value
      ? { primaryKey: value.id, value, continue: advance }
      : null;
    h.request.onsuccess?.();
  }
  advance();
  h.tx.oncomplete?.();
  const entries = await pending;
  expect(entries.map((e) => e.key)).toEqual(['a', 'b', 'old', 'corrupt']);
  expect(entries[3].error).toContain('Unsupported');
});
test('schema creation and duplicate-key errors use native add and never overwrite', async () => {
  const h = harness();
  const pending = h.storage.save(await saved());
  const assertion = expect(pending).rejects.toThrow('duplicate');
  h.opening.onupgradeneeded?.();
  expect(h.db.createObjectStore).toHaveBeenCalledWith('experiments', {
    keyPath: 'id',
  });
  await opened(h);
  h.tx.error = new Error('duplicate');
  h.tx.onabort?.();
  await assertion;
  expect(h.objectStore.add).toHaveBeenCalledOnce();
});
