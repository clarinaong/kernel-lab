import { Disclosure } from '../components/disclosure';
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { Button, Input, Select, Textarea } from '../components/controls';
import { LearnLayout } from '../components/layouts';
import { EmptyState, ErrorState, LoadingState } from '../components/states';
import { ValidationWorkerClient } from '../validation/client';
import type { MemoryWorkload } from '../types/generated/inputs';
import { policies } from './draft';
import type { MemoryDraft } from './draft';
import { createMemoryStore } from './store';
import { MemoryExampleControls } from './example-controls';
import { MemoryResults } from './results';
import { MemoryPlaybackControls } from './playback-controls';
import { MemoryInspection } from './inspection';

export function MemoryScreen() {
  const [store] = useState(createMemoryStore);
  const state = useStore(store);
  const algorithm = useRef<HTMLSelectElement>(null);
  const worker = useRef<ValidationWorkerClient | null>(null);
  useEffect(() => {
    function visibilityChanged() {
      if (document.hidden) store.getState().pause();
    }
    document.addEventListener('visibilitychange', visibilityChanged);
    return () => {
      document.removeEventListener('visibilitychange', visibilityChanged);
      store.getState().abandon();
      worker.current?.dispose();
      worker.current = null;
    };
  }, [store]);
  function update<K extends keyof MemoryDraft>(key: K, value: MemoryDraft[K]) {
    state.edit((draft) => ({ ...draft, [key]: value }));
  }
  async function execute(input: MemoryWorkload) {
    const client =
      worker.current ?? (worker.current = new ValidationWorkerClient());
    try {
      return await client.executeMemory(input, { outputMode: 'trace' });
    } catch (error) {
      client.dispose();
      if (worker.current === client) worker.current = null;
      throw error;
    }
  }
  const runStatus =
    state.status === 'running'
      ? 'Running simulation…'
      : state.completed
        ? 'Simulation complete. Results are available below.'
        : '';
  return (
    <div className="memory-learning mt-6 space-y-3">
      <LearnLayout
        configuration={
          <form
            id="memory-configuration"
            aria-label="Page replacement configuration"
            noValidate
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void store.getState().run(execute);
            }}
          >
            <h2 className="text-xl font-semibold">Simulation inputs</h2>
            <MemoryExampleControls
              loadedExampleId={state.loadedExampleId}
              exampleModified={state.exampleModified}
              loadExample={(id) => {
                state.loadExample(id);
                algorithm.current?.focus();
              }}
            />
            <p className="text-label text-secondary">
              Run simulation uses these inputs. Edit them directly, or fill them
              from an optional example.
            </p>

            {state.error && (
              <ErrorState
                announce
                heading={
                  state.error.kind === 'worker'
                    ? 'Worker failure'
                    : state.error.kind === 'input' ||
                        Object.keys(state.fields).length
                      ? 'Check configuration'
                      : 'Simulation could not complete'
                }
                message={state.error.message}
              />
            )}

            <div className={runStatus ? undefined : 'sr-only'}>
              <LoadingState label={runStatus} />
            </div>
            <Select
              ref={algorithm}
              label="Replacement algorithm"
              value={state.draft.policy}
              onChange={(event) => {
                const policy = policies.find(
                  (policy) => policy.value === event.target.value,
                );
                if (policy) update('policy', policy.value);
              }}
            >
              {policies.map((policy) => (
                <option key={policy.value} value={policy.value}>
                  {policy.label}
                </option>
              ))}
            </Select>
            <Input
              label="Number of page frames"
              inputMode="numeric"
              value={state.draft.frames}
              error={state.fields['/frameCount']}
              onChange={(event) => update('frames', event.target.value)}
            />
            <Textarea
              label="Reference string"
              rows={3}
              helpText="Separate nonnegative integer pages with commas or whitespace. Page 0 is valid. Leave blank for an empty workload."
              value={state.draft.references}
              error={state.fields['/references']}
              onChange={(event) => update('references', event.target.value)}
            />
            <Button type="submit" disabled={state.status === 'running'}>
              Run simulation
            </Button>
          </form>
        }
        visualization={
          <MemoryInspection
            run={state.completed}
            selected={state.selectedReference}
            onSelect={state.selectReference}
          />
        }
        playback={<MemoryPlaybackControls {...state} />}
        explanation={
          <p className="max-w-prose text-secondary">
            Optimal uses future knowledge of the reference string. It is a
            theoretical offline comparison baseline.
          </p>
        }
        metrics={
          state.completed ? (
            <div className="space-y-3">
              <p aria-label="Completed run summary" className="text-secondary">
                Completed run · {state.completed.result.metrics.faults} faults ·{' '}
                {state.completed.result.metrics.hits} hits.
              </p>
              <Disclosure title="Detailed run metrics">
                <MemoryResults run={state.completed} />
              </Disclosure>
            </div>
          ) : (
            <EmptyState
              heading={
                state.status === 'running' ? 'Awaiting results' : 'Ready to run'
              }
              description={
                state.status === 'running'
                  ? 'The simulation is running. Any edits will require a new run.'
                  : 'Choose a replacement algorithm, enter page frames and references, then run the simulation.'
              }
            />
          )
        }
      />
    </div>
  );
}
