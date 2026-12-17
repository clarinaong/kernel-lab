import { Disclosure } from '../components/disclosure';
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { Button, Input, Select } from '../components/controls';
import { LearnLayout } from '../components/layouts';
import { EmptyState, ErrorState, LoadingState } from '../components/states';
import { ValidationWorkerClient } from '../validation/client';
import type { CpuWorkload } from '../types/generated/inputs';
import type { CpuDraft, Policy } from './draft';
import { createCpuStore } from './store';
import { ProcessEditor } from './process-editor';
import { CpuResults } from './results';
import { CpuTimeline } from './timeline';
import { CpuInspectionPanel } from './inspection';
import { CpuExplanations } from './explanations';
import { CpuExampleControls } from './example-controls';
import { CpuEventControls } from './event-controls';
import { inspectionAvailability } from './inspection-state';

const policies: { value: Policy; label: string }[] = [
  { value: 'fcfs', label: 'FCFS' },
  { value: 'sjf', label: 'SJF' },
  { value: 'srtf', label: 'SRTF' },
  { value: 'roundRobin', label: 'Round Robin' },
  { value: 'mlfq', label: 'MLFQ' },
];

export function CpuScreen() {
  const [store] = useState(createCpuStore);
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

  function update<K extends keyof CpuDraft>(key: K, value: CpuDraft[K]) {
    state.edit((draft) => ({ ...draft, [key]: value }));
  }
  async function execute(input: CpuWorkload) {
    const client =
      worker.current ?? (worker.current = new ValidationWorkerClient());
    try {
      return await client.executeCpu(input, { outputMode: 'trace' });
    } catch (error) {
      // A failed transport may be terminal. Retire only this request's worker;
      // cleanup or a later mount may already own a different instance.
      client.dispose();
      if (worker.current === client) worker.current = null;
      throw error;
    }
  }
  const { draft, fields } = state;
  const runStatus =
    state.status === 'running'
      ? 'Running simulation…'
      : state.completed
        ? 'Simulation complete. Results are available below.'
        : '';
  const queueErrors = Object.entries(fields)
    .filter(([field]) => field.startsWith('/algorithm/timeQuantums'))
    .map(([field, message]) => {
      const index = field.split('/')[3];
      return index === undefined
        ? message
        : `Queue ${Number(index) + 1}: ${message}`;
    });
  return (
    <div className="mt-6 space-y-6">
      <CpuExampleControls
        loadedExampleId={state.loadedExampleId}
        exampleModified={state.exampleModified}
        loadExample={(id) => {
          state.loadExample(id);
          algorithm.current?.focus();
        }}
      />
      <LearnLayout
        configuration={
          <form
            id="cpu-configuration"
            aria-label="CPU configuration"
            noValidate
            className="space-y-6"
            onSubmit={(event) => {
              event.preventDefault();
              void store.getState().run(execute);
            }}
          >
            <h2 className="text-xl font-semibold">Simulation inputs</h2>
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
                    : state.error.kind === 'input' || Object.keys(fields).length
                      ? 'Check configuration'
                      : 'Simulation could not complete'
                }
                message={state.error.message}
              />
            )}

            <div className={runStatus ? undefined : 'sr-only'}>
              <LoadingState label={runStatus} />
            </div>
            <div className="space-y-4">
              <Select
                ref={algorithm}
                label="Scheduling algorithm"
                value={draft.policy}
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
              {draft.policy === 'roundRobin' && (
                <Input
                  label="Time quantum"
                  inputMode="numeric"
                  helpText="Simulated ticks per time slice."
                  value={draft.quantum}
                  error={fields['/algorithm/timeQuantum']}
                  onChange={(event) => update('quantum', event.target.value)}
                />
              )}
              <Disclosure
                title={`Advanced settings · overhead ${draft.overhead || 'unset'} ticks${draft.policy === 'mlfq' ? ' · MLFQ tuning' : ''}`}
                attention={
                  fields['/contextSwitchOverhead'] ||
                  queueErrors.length ||
                  fields['/algorithm/priorityBoostInterval']
                    ? fields
                    : false
                }
              >
                {draft.policy === 'mlfq' && (
                  <>
                    <Input
                      label="Queue quantums"
                      helpText="Comma-separated simulated ticks, highest to lowest priority."
                      value={draft.quantums}
                      error={[...new Set(queueErrors)].join(' ') || undefined}
                      onChange={(event) =>
                        update('quantums', event.target.value)
                      }
                    />
                    <Input
                      label="Priority-boost interval"
                      inputMode="numeric"
                      helpText="Simulated ticks between boosts. Leave blank to disable boosts."
                      value={draft.boost}
                      error={fields['/algorithm/priorityBoostInterval']}
                      onChange={(event) => update('boost', event.target.value)}
                    />
                  </>
                )}
                <Input
                  label="Context-switch overhead"
                  inputMode="numeric"
                  helpText="Simulated ticks per context switch."
                  value={draft.overhead}
                  error={fields['/contextSwitchOverhead']}
                  onChange={(event) => update('overhead', event.target.value)}
                />
              </Disclosure>
            </div>
            <ProcessEditor
              processes={draft.processes}
              fields={fields}
              onChange={(processes) => update('processes', processes)}
            />
            <Button type="submit" disabled={state.status === 'running'}>
              Run simulation
            </Button>
          </form>
        }
        visualization={
          <>
            <CpuTimeline
              run={state.completed}
              inspectedTime={
                inspectionAvailability(state.completed) === 'ready'
                  ? state.playbackTime
                  : undefined
              }
            />
            {state.completed && (
              <CpuExplanations
                run={state.completed}
                boundary={state.boundary}
              />
            )}
          </>
        }
        playback={
          <CpuEventControls
            run={state.completed}
            boundary={state.boundary}
            step={state.step}
            playing={state.playing}
            speed={state.speed}
            setSpeed={state.setSpeed}
            play={state.play}
            pause={state.pause}
            reset={state.reset}
            announcement={state.announcement}
          />
        }
        explanation={
          state.completed && (
            <div className="space-y-6">
              {state.playbackTime >
                (state.completed.result.trace?.events[state.boundary - 1]
                  ?.time ?? 0) && (
                <p className="text-label text-secondary">
                  The timeline is at tick {state.playbackTime}. Details below
                  show{' '}
                  {state.boundary === 0
                    ? 'the initial state'
                    : 'the last recorded event'}
                  .
                </p>
              )}
              <CpuInspectionPanel
                run={state.completed}
                boundary={state.boundary}
                onBoundaryChange={state.selectBoundary}
              />
            </div>
          )
        }
        metrics={
          state.completed ? (
            <div className="space-y-3">
              <p aria-label="Completed run summary" className="text-secondary">
                Completed run ·{' '}
                {state.completed.result.aggregates.completedProcesses} processes
                · {state.completed.result.aggregates.totalDuration} simulated
                ticks.
              </p>
              <Disclosure title="Detailed run metrics">
                <CpuResults run={state.completed} />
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
                  : 'Configure the processes and run a simulation to see its metrics.'
              }
            />
          )
        }
      />
    </div>
  );
}
