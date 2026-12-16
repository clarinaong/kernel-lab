import { ExportControls } from '../exports/controls';
import type { Comparison } from '../experiments/store';
import { useEffect, useRef, useState } from 'react';
import type { createExperimentStore } from '../experiments/store';
import { createSavedRecord } from './records';
import { ExperimentStorage, storageMessage } from './storage';
import { Button, Input } from '../components/controls';

type Store = ReturnType<typeof createExperimentStore>;
export function SaveControls({
  store,
  storage = new ExperimentStorage(),
  comparison: displayed,
  executionActive = false,
}: {
  store: Store;
  storage?: ExperimentStorage;
  comparison?: Comparison;
  executionActive?: boolean;
}) {
  const comparison =
    displayed ?? store.getState()[store.getState().module].comparison;
  const terminal =
    !!comparison &&
    ['success', 'cancelled', 'partial failure'].includes(comparison.status);
  const [name, setName] = useState(comparison?.saved?.name ?? '');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const [nameError, setNameError] = useState('');
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function save() {
    if (lock.current) return;
    if (!name.trim() || name.trim().length > 200) {
      setNameError('Enter a name from 1 to 200 characters.');
      nameInput.current?.focus();
      return;
    }
    setNameError('');
    lock.current = true;
    setPending(true);
    setError('');
    setMessage('');
    try {
      const record = createSavedRecord(store.getState(), name);
      await storage.save(record);
      if (mounted.current)
        setMessage(
          `Saved “${record.name}” locally. Saving again creates a new record.`,
        );
    } catch (error) {
      if (mounted.current) setError(storageMessage(error));
    } finally {
      lock.current = false;
      if (mounted.current) setPending(false);
    }
  }
  return (
    <div className="space-y-6">
      {terminal && (
        <section aria-label="Save experiment" className="space-y-3">
          <p>
            Save a snapshot locally in this browser and site. Browser data
            clearing can remove saved experiments.
          </p>
          <Input
            ref={nameInput}
            label="Experiment name"
            error={nameError}
            helpText="Optional for exports; required when saving locally."
            value={name}
            maxLength={200}
            onChange={(event) => {
              setName(event.target.value);
              setNameError('');
            }}
          />
          <Button disabled={pending} onClick={() => void save()}>
            {pending ? 'Saving…' : 'Save experiment'}
          </Button>
          {message && (
            <p role="status" className="break-words">
              {message}{' '}
              <a href="#/saved" className="underline">
                Browse saved experiments
              </a>
            </p>
          )}
          {error && <p role="alert">{error}</p>}
        </section>
      )}
      {comparison && (
        <ExportControls
          comparison={comparison}
          name={name}
          executionActive={executionActive}
        />
      )}
    </div>
  );
}
