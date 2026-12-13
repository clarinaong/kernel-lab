import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/controls';
import { validateRestoredInputs } from './restore';
import { ValidationWorkerClient } from '../validation/client';
import type { SavedRecord } from './records';
import { ExperimentStorage, storageMessage } from './storage';
import type { SavedEntry } from './storage';

export function SavedExperimentsScreen({
  onOpen,
  storage = new ExperimentStorage(),
}: {
  onOpen: (record: SavedRecord) => void;
  storage?: ExperimentStorage;
}) {
  const adapter = useRef(storage);
  const [entries, setEntries] = useState<SavedEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<IDBValidKey>();
  const [notice, setNotice] = useState('');
  const epoch = useRef({ value: 0 });
  const lock = useRef(false);
  const worker = useRef<ValidationWorkerClient | null>(null);
  async function load() {
    const token = ++epoch.current.value;
    setLoading(true);
    setError('');
    try {
      const next = await adapter.current.list();
      if (token === epoch.current.value) setEntries(next);
    } catch (error) {
      if (token === epoch.current.value) setError(storageMessage(error));
    } finally {
      if (token === epoch.current.value) setLoading(false);
    }
  }
  useEffect(() => {
    const token = ++epoch.current.value;
    const owner = worker;
    const session = epoch.current;
    void adapter.current
      .list()
      .then((next) => {
        if (token === epoch.current.value) setEntries(next);
      })
      .catch((error: unknown) => {
        if (token === epoch.current.value) setError(storageMessage(error));
      })
      .finally(() => {
        if (token === epoch.current.value) setLoading(false);
      });
    return () => {
      session.value++;
      owner.current?.dispose();
      owner.current = null;
    };
  }, []);
  async function act(entry: SavedEntry, remove: boolean) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const token = epoch.current.value;
    try {
      if (remove) {
        await adapter.current.delete(entry.key);
        if (token === epoch.current.value) {
          setEntries((all) => all.filter((item) => item !== entry));
          setConfirm(undefined);
          setNotice('Saved experiment deleted.');
        }
      } else if (entry.record) {
        const client =
          worker.current ?? (worker.current = new ValidationWorkerClient());
        await validateRestoredInputs(entry.record, client);
        if (token === epoch.current.value)
          onOpen(structuredClone(entry.record));
      }
    } catch (error) {
      if (token === epoch.current.value) setError(storageMessage(error));
      worker.current?.dispose();
      worker.current = null;
    } finally {
      lock.current = false;
      if (token === epoch.current.value) setBusy(false);
    }
  }
  return (
    <div className="mt-6 space-y-6">
      <p>
        Experiments are local to this browser and site. They are not synced or
        backed up; clearing browser data can remove them.
      </p>
      {loading && <p role="status">Loading saved experiments…</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!loading && (
        <Button disabled={busy} onClick={() => void load()}>
          Refresh saved experiments
        </Button>
      )}
      {!loading && !error && entries.length === 0 && (
        <p>
          No saved experiments yet. Run an experiment, then save its results.
        </p>
      )}
      <ul className="space-y-6">
        {entries.map((entry, index) => (
          <li key={index} className="border border-border p-4 space-y-3">
            {entry.record ? (
              <>
                <h2 className="text-xl font-semibold break-words">
                  {entry.record.name}
                </h2>
                <p>
                  {entry.record.module === 'cpu'
                    ? 'CPU Scheduling'
                    : 'Page Replacement'}{' '}
                  ·{' '}
                  {entry.record.experimentType === 'sweep'
                    ? 'Parameter sweep'
                    : 'Single comparison'}
                </p>
                <p>
                  Saved{' '}
                  <time dateTime={entry.record.createdAt}>
                    {new Date(entry.record.createdAt).toLocaleString()}
                  </time>
                </p>
                <p>
                  {entry.record.comparison.status === 'success'
                    ? 'Complete'
                    : `Incomplete — ${entry.record.comparison.status}`}
                </p>
                <Button
                  className="max-w-full break-all whitespace-normal"
                  disabled={busy || loading}
                  onClick={() => void act(entry, false)}
                >
                  Open {entry.record.name}
                </Button>
              </>
            ) : (
              <>
                <h2 className="font-semibold">Unavailable saved record</h2>
                <p>{entry.error}</p>
              </>
            )}
            {confirm === entry.key ? (
              <div className="space-y-3">
                <p className="break-words">
                  Delete{' '}
                  {entry.record
                    ? `“${entry.record.name}”`
                    : 'this incompatible record'}{' '}
                  from this browser? This cannot be undone.
                </p>
                <Button
                  disabled={busy || loading}
                  onClick={() => void act(entry, true)}
                >
                  Confirm delete
                </Button>{' '}
                <Button
                  disabled={busy || loading}
                  onClick={() => setConfirm(undefined)}
                >
                  Keep record
                </Button>
              </div>
            ) : (
              <Button
                className="max-w-full break-all whitespace-normal"
                disabled={busy || loading}
                onClick={() => setConfirm(entry.key)}
              >
                Delete {entry.record?.name ?? 'unavailable record'}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {busy && <p role="status">Completing local experiment operation…</p>}
    </div>
  );
}
