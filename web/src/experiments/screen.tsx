import { Disclosure } from '../components/disclosure';
import { SaveControls } from '../saved/save-controls';
import type { SavedRecord } from '../saved/records';
import { SweepResults } from './sweep-results';
import { SweepControls } from './sweep-controls';
import { parameters } from './sweep';
import { GenerationControls } from './generation-controls';
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { Button, Input, Select, Textarea } from '../components/controls';
import { ExperimentLayout } from '../components/layouts';
import { ProcessEditor } from '../cpu/process-editor';
import {
  policies as memoryPolicies,
  parseDraft as parseMemory,
} from '../memory/draft';
import { parseDraft as parseCpu, type FieldErrors } from '../cpu/draft';
import { ValidationWorkerClient } from '../validation/client';
import { cpuPolicies, createExperimentStore } from './store';
import { ExperimentResults } from './results';

export function ExperimentScreen({ restored }: { restored?: SavedRecord }) {
  const [store] = useState(() => {
    const store = createExperimentStore();
    if (restored) store.getState().restore(restored);
    return store;
  });
  const state = useStore(store);
  const worker = useRef<ValidationWorkerClient | null>(null);
  useEffect(
    () => () => {
      store.getState().abandon();
      worker.current?.dispose();
      worker.current = null;
    },
    [store],
  );
  const cpu = state.module === 'cpu';
  const config = state[state.module];
  const comparison = config.comparison;
  const draft = state.cpu.draft;
  const sweeping = config.experimentMode === 'sweep';
  const quantumSweep = sweeping && config.sweep.parameter === 'quantum';
  const fields: FieldErrors = {};
  if (config.error) {
    if (cpu) {
      const policies = quantumSweep
        ? ['roundRobin' as const]
        : state.cpu.selected;
      for (const policy of cpuPolicies.filter((item) =>
        policies.includes(item.value),
      )) {
        const parsed = parseCpu({
          ...draft,
          policy: policy.value,
          processes: config.inputMode === 'manual' ? draft.processes : [],
          overhead:
            sweeping && config.sweep.parameter === 'overhead'
              ? '0'
              : draft.overhead,
          quantum: quantumSweep ? '1' : draft.quantum,
        });
        Object.assign(fields, parsed.errors);
      }
    } else {
      Object.assign(
        fields,
        parseMemory({
          ...state.memory.draft,
          frames: sweeping ? '1' : state.memory.draft.frames,
          references:
            config.inputMode === 'manual' ? state.memory.draft.references : '',
        }).errors,
      );
    }
  }
  const activeRow = comparison?.rows.find(
    (row) => (row.jobId ?? row.policy) === comparison.activeJob,
  );
  const sweepResult = comparison?.snapshot.sweep;
  function updateCpu(key: keyof typeof draft, value: string) {
    state.editCpu({ ...draft, [key]: value });
  }
  function client(): Pick<
    ValidationWorkerClient,
    | 'cancelExecutions'
    | 'executeCpu'
    | 'executeMemory'
    | 'generateCpu'
    | 'generateCpuPreset'
    | 'generateMemory'
    | 'generateMemoryPattern'
    | 'generateMemoryLocality'
  > {
    async function request<R>(
      call: (owned: ValidationWorkerClient) => Promise<R>,
    ): Promise<R> {
      let owned: ValidationWorkerClient | null = null;
      try {
        if (worker.current?.isDisposed?.()) worker.current = null;
        owned =
          worker.current ?? (worker.current = new ValidationWorkerClient());
        return await call(owned);
      } catch (error) {
        if (!(
          error instanceof Error && error.name === 'ExecutionCancelledError'
        )) {
          owned?.dispose();
          if (worker.current === owned) worker.current = null;
        }
        throw error;
      }
    }
    return {
      cancelExecutions: (comparisonId) =>
        worker.current?.cancelExecutions(comparisonId) ?? Promise.resolve(),
      executeCpu: (input, options, control) =>
        request((owned) => owned.executeCpu(input, options, control)),
      executeMemory: (input, options, control) =>
        request((owned) => owned.executeMemory(input, options, control)),
      generateCpu: (input) => request((owned) => owned.generateCpu(input)),
      generateCpuPreset: (input) =>
        request((owned) => owned.generateCpuPreset(input)),
      generateMemory: (input) =>
        request((owned) => owned.generateMemory(input)),
      generateMemoryPattern: (input) =>
        request((owned) => owned.generateMemoryPattern(input)),
      generateMemoryLocality: (input) =>
        request((owned) => owned.generateMemoryLocality(input)),
    };
  }
  async function run() {
    if (!store.getState().busy) await store.getState().run(client());
  }
  async function generate() {
    if (!store.getState().busy) await store.getState().generate(client());
  }
  const status =
    state.generationRun?.module === state.module
      ? 'Generating workload…'
      : comparison?.status === 'cancelling'
        ? 'Cancelling comparison…'
        : comparison?.status === 'cancelled'
          ? 'Comparison cancelled. Completed results belong to an incomplete comparison.'
          : comparison?.status === 'running'
            ? `Running ${comparison.rows.find((row) => row.status === 'running')?.label ?? 'comparison'}…`
            : state.busy
              ? 'Stopping obsolete work. Waiting for the worker to release it.'
              : comparison?.status === 'success'
                ? 'Comparison complete. All algorithms succeeded.'
                : comparison?.status === 'partial failure'
                  ? 'Comparison finished with failures. Unfinished algorithms are marked not run.'
                  : config.inputMode === 'generated' && !config.materialized
                    ? 'No generated workload is ready. Generate before comparing.'
                    : 'Ready to compare.';
  const announcement = !sweepResult
    ? status
    : comparison?.status === 'running'
      ? 'Sweep running. Curves are incomplete.'
      : comparison?.status === 'cancelling'
        ? 'Cancelling sweep… Curves are incomplete.'
        : comparison?.status === 'cancelled'
          ? 'Sweep cancelled. Completed results belong to an incomplete sweep.'
          : comparison?.status === 'success'
            ? 'Sweep complete. All jobs succeeded.'
            : 'Sweep incomplete. Some jobs failed or did not run.';
  return (
    <div className="mt-6 space-y-6">
      <Select
        label="Experiment module"
        value={state.module}
        onChange={(event) =>
          state.switchModule(event.target.value === 'memory' ? 'memory' : 'cpu')
        }
      >
        <option value="cpu">CPU Scheduling</option>
        <option value="memory">Page Replacement</option>
      </Select>

      <ExperimentLayout
        configuration={
          <form
            id="experiment-configuration"
            aria-label="Comparison configuration"
            className="space-y-6"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void run();
            }}
          >
            <h2 className="text-xl font-semibold">
              Choose algorithms and workload
            </h2>
            <Disclosure title="Parameter sweeps" attention={sweeping}>
              <p>
                Compare algorithms first, or vary one setting across a range of
                values.
              </p>
              <Select
                label="Experiment type"
                value={config.experimentMode}
                onChange={(event) =>
                  state.setExperimentMode(
                    event.target.value === 'sweep' ? 'sweep' : 'single',
                  )
                }
              >
                <option value="single">Compare algorithms</option>
                <option value="sweep">Parameter sweep</option>
              </Select>
              {sweeping && (
                <SweepControls
                  module={state.module}
                  draft={config.sweep}
                  selectedCount={config.selected.length}
                  edit={state.editSweep}
                />
              )}
            </Disclosure>
            <Select
              label="Workload source"
              value={config.inputMode}
              onChange={(event) =>
                state.setInputMode(
                  event.target.value === 'generated' ? 'generated' : 'manual',
                )
              }
            >
              <option value="manual">Manual</option>
              <option value="generated">Generated</option>
            </Select>
            {config.inputMode === 'generated' &&
              (cpu ? (
                <GenerationControls
                  module="cpu"
                  draft={state.cpu.generator}
                  edit={state.editCpuGenerator}
                  fields={config.generationFields}
                  error={config.generationError}
                  busy={state.busy}
                  generate={() => void generate()}
                  materialized={config.materialized}
                />
              ) : (
                <GenerationControls
                  module="memory"
                  draft={state.memory.generator}
                  edit={state.editMemoryGenerator}
                  fields={config.generationFields}
                  error={config.generationError}
                  busy={state.busy}
                  generate={() => void generate()}
                  materialized={config.materialized}
                />
              ))}
            {!quantumSweep && (
              <fieldset className="space-y-3">
                <legend className="font-semibold">Algorithms</legend>
                <p className="text-label">
                  {sweeping
                    ? 'Select at least one algorithm.'
                    : 'Select at least two algorithms.'}
                </p>
                {(cpu ? cpuPolicies : memoryPolicies).map((policy) => (
                  <label key={policy.value} className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={config.selected.includes(policy.value)}
                      onChange={(event) =>
                        state.select(
                          state.module,
                          event.target.checked
                            ? [...config.selected, policy.value]
                            : config.selected.filter(
                                (value) => value !== policy.value,
                              ),
                        )
                      }
                    />
                    {policy.label}
                  </label>
                ))}
              </fieldset>
            )}
            {cpu ? (
              <>
                {config.selected.includes('roundRobin') && !quantumSweep && (
                  <Input
                    label="Time quantum"
                    error={fields['/algorithm/timeQuantum']}
                    helpText="Simulated ticks per Round Robin time slice."
                    value={draft.quantum}
                    onChange={(event) =>
                      updateCpu('quantum', event.target.value)
                    }
                  />
                )}
                {(!(sweeping && config.sweep.parameter === 'overhead') ||
                  (config.selected.includes('mlfq') && !quantumSweep)) && (
                  <Disclosure
                    title={
                      sweeping && config.sweep.parameter === 'overhead'
                        ? 'Advanced settings · MLFQ tuning'
                        : `Advanced settings · overhead ${draft.overhead || 'unset'} ticks${config.selected.includes('mlfq') && !quantumSweep ? ' · MLFQ tuning' : ''}`
                    }
                    attention={Object.keys(fields).some(
                      (key) =>
                        key === '/contextSwitchOverhead' ||
                        key.startsWith('/algorithm/'),
                    )}
                  >
                    {config.selected.includes('mlfq') && !quantumSweep && (
                      <>
                        <Input
                          label="Queue quantums"
                          error={
                            Object.entries(fields)
                              .filter(([key]) =>
                                key.startsWith('/algorithm/timeQuantums'),
                              )
                              .map(
                                ([key, message]) =>
                                  `Queue ${Number(key.split('/')[3]) + 1}: ${message}`,
                              )
                              .join(' ') || undefined
                          }
                          helpText="Comma-separated simulated ticks, highest to lowest priority."
                          value={draft.quantums}
                          onChange={(event) =>
                            updateCpu('quantums', event.target.value)
                          }
                        />
                        <Input
                          label="Priority-boost interval"
                          error={fields['/algorithm/priorityBoostInterval']}
                          helpText="Simulated ticks between boosts. Leave blank to disable boosts."
                          value={draft.boost}
                          onChange={(event) =>
                            updateCpu('boost', event.target.value)
                          }
                        />
                      </>
                    )}
                    {!(sweeping && config.sweep.parameter === 'overhead') && (
                      <Input
                        label="Context-switch overhead"
                        error={fields['/contextSwitchOverhead']}
                        inputMode="numeric"
                        helpText="Shared simulated ticks per context switch."
                        value={draft.overhead}
                        onChange={(event) =>
                          updateCpu('overhead', event.target.value)
                        }
                      />
                    )}
                  </Disclosure>
                )}
                {config.inputMode === 'manual' && (
                  <ProcessEditor
                    processes={draft.processes}
                    fields={fields}
                    onChange={(processes) =>
                      state.editCpu({ ...draft, processes })
                    }
                  />
                )}
              </>
            ) : (
              <>
                {!sweeping && (
                  <Input
                    label="Number of page frames"
                    error={fields['/frameCount']}
                    inputMode="numeric"
                    value={state.memory.draft.frames}
                    onChange={(event) =>
                      state.editMemory({
                        ...state.memory.draft,
                        frames: event.target.value,
                      })
                    }
                  />
                )}
                {config.inputMode === 'manual' && (
                  <Textarea
                    label="Reference string"
                    error={fields['/references']}
                    rows={5}
                    helpText="Separate nonnegative integer pages with commas or whitespace. Leave blank for an empty workload."
                    value={state.memory.draft.references}
                    onChange={(event) =>
                      state.editMemory({
                        ...state.memory.draft,
                        references: event.target.value,
                      })
                    }
                  />
                )}
                <p>
                  Optimal is an offline baseline using future knowledge of the
                  reference string.
                </p>
              </>
            )}
            {config.error && (
              <p role="alert" className="field-error">
                {config.error}
              </p>
            )}
          </form>
        }
        executionControls={
          <div className="flex flex-wrap gap-3">
            <Button
              type="submit"
              form="experiment-configuration"
              disabled={
                state.busy ||
                (config.inputMode === 'generated' && !config.materialized)
              }
            >
              {sweeping ? 'Run sweep' : 'Compare algorithms'}
            </Button>
            {(comparison?.status === 'running' ||
              comparison?.status === 'cancelling' ||
              comparison?.status === 'cancelled') && (
              <Button
                appearance="secondary"
                aria-disabled={comparison.status !== 'running'}
                onClick={() => {
                  if (comparison.status === 'running')
                    void store.getState().cancel();
                }}
              >
                {comparison.status === 'cancelling'
                  ? 'Cancelling…'
                  : comparison.status === 'cancelled'
                    ? 'Cancelled'
                    : sweepResult
                      ? 'Cancel sweep'
                      : 'Cancel comparison'}
              </Button>
            )}
          </div>
        }
        summary={
          <div className="space-y-4">
            {comparison?.saved && (
              <p role="status" className="break-words">
                Saved results: “{comparison.saved.name}”, saved{' '}
                {new Date(comparison.saved.timestamp).toLocaleString()}. Exact
                engine build metadata is unavailable. Rerunning uses the current
                engine.
              </p>
            )}
            <p role="status" aria-live="polite">
              {sweepResult
                ? announcement
                : comparison?.status === 'running'
                  ? 'Comparison running.'
                  : status}
            </p>
            {comparison && (
              <>
                <p>
                  {
                    comparison.rows.filter(
                      (row) =>
                        row.status === 'completed' || row.status === 'failed',
                    ).length
                  }{' '}
                  of {comparison.rows.length} algorithm jobs finished.
                </p>
                {comparison.status === 'running' && (
                  <p>
                    Current algorithm: {activeRow?.label}
                    {sweepResult &&
                      activeRow?.value !== undefined &&
                      ` · ${parameters[sweepResult.parameter].label}: ${activeRow.value} ${parameters[sweepResult.parameter].unit}`}
                  </p>
                )}
                {comparison.status === 'running' && comparison.progress && (
                  <p aria-label="Execution progress">
                    {comparison.progress.phase === 'preprocessing'
                      ? `Preprocessing: ${comparison.progress.preprocessed} of ${comparison.progress.total} input entries prepared.`
                      : comparison.progress.phase === 'finalizing'
                        ? `Finalizing metrics and output. ${comparison.progress.completed} of ${comparison.progress.total} ${cpu ? 'processes' : 'references'} completed.`
                        : `${comparison.progress.completed} of ${comparison.progress.total} ${cpu ? 'processes' : 'references'} completed.`}
                  </p>
                )}
                {comparison.status === 'running' && (
                  <p className="text-label text-secondary">
                    Counts show completed items, not remaining time.
                  </p>
                )}
              </>
            )}
          </div>
        }
        comparisonResults={
          comparison && (
            <div className="space-y-6">
              {comparison.snapshot.sweep ? (
                <SweepResults comparison={comparison} />
              ) : (
                <ExperimentResults comparison={comparison} />
              )}
              <SaveControls
                key={comparison.id}
                store={store}
                comparison={comparison}
                executionActive={state.busy}
              />
            </div>
          )
        }
      />
    </div>
  );
}
