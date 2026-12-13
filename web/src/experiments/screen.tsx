import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { Button, Input, Select, Textarea } from '../components/controls';
import { ExperimentLayout } from '../components/layouts';
import { ProcessEditor } from '../cpu/process-editor';
import { policies as memoryPolicies } from '../memory/draft';
import { ValidationWorkerClient } from '../validation/client';
import { cpuPolicies, createExperimentStore } from './store';
import { ExperimentResults } from './results';

export function ExperimentScreen() {
  const [store] = useState(createExperimentStore);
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
  function updateCpu(key: keyof typeof draft, value: string) {
    state.editCpu({ ...draft, [key]: value });
  }
  async function run() {
    if (store.getState().busy) return;
    const client =
      worker.current ?? (worker.current = new ValidationWorkerClient());
    // Retire a worker after transport failure, allowing a later comparison to retry.
    const execute = {
      executeCpu: client.executeCpu.bind(client),
      executeMemory: client.executeMemory.bind(client),
    };
    const guarded = {
      executeCpu: async (...args: Parameters<typeof execute.executeCpu>) => {
        try {
          return await execute.executeCpu(...args);
        } catch (error) {
          client.dispose();
          if (worker.current === client) worker.current = null;
          throw error;
        }
      },
      executeMemory: async (
        ...args: Parameters<typeof execute.executeMemory>
      ) => {
        try {
          return await execute.executeMemory(...args);
        } catch (error) {
          client.dispose();
          if (worker.current === client) worker.current = null;
          throw error;
        }
      },
    };
    await store.getState().run(guarded);
  }
  const status =
    comparison?.status === 'running'
      ? `Running ${comparison.rows.find((row) => row.status === 'running')?.label ?? 'comparison'}…`
      : state.busy
        ? 'Previous computation is finishing. Its response will be ignored; remaining jobs will not start.'
        : comparison?.status === 'success'
          ? 'Comparison complete. All algorithms succeeded.'
          : comparison?.status === 'partial failure'
            ? 'Comparison finished with failures. Unfinished algorithms are marked not run.'
            : 'Ready to compare.';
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
            <h2 className="text-xl font-semibold">Configuration</h2>
            <fieldset className="space-y-3">
              <legend className="font-semibold">Algorithms</legend>
              <p className="text-label">Select at least two algorithms.</p>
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
            {cpu ? (
              <>
                {config.selected.includes('roundRobin') && (
                  <Input
                    label="Time quantum"
                    helpText="Simulated ticks per Round Robin time slice."
                    value={draft.quantum}
                    onChange={(event) =>
                      updateCpu('quantum', event.target.value)
                    }
                  />
                )}
                {config.selected.includes('mlfq') && (
                  <>
                    <Input
                      label="Queue quantums"
                      helpText="Comma-separated simulated ticks, highest to lowest priority."
                      value={draft.quantums}
                      onChange={(event) =>
                        updateCpu('quantums', event.target.value)
                      }
                    />
                    <Input
                      label="Priority-boost interval"
                      helpText="Simulated ticks between boosts. Leave blank to disable boosts."
                      value={draft.boost}
                      onChange={(event) =>
                        updateCpu('boost', event.target.value)
                      }
                    />
                  </>
                )}
                <Input
                  label="Context-switch overhead"
                  inputMode="numeric"
                  helpText="Shared simulated ticks per context switch."
                  value={draft.overhead}
                  onChange={(event) =>
                    updateCpu('overhead', event.target.value)
                  }
                />
                <ProcessEditor
                  processes={draft.processes}
                  fields={{}}
                  onChange={(processes) =>
                    state.editCpu({ ...draft, processes })
                  }
                />
              </>
            ) : (
              <>
                <Input
                  label="Number of page frames"
                  inputMode="numeric"
                  value={state.memory.draft.frames}
                  onChange={(event) =>
                    state.editMemory({
                      ...state.memory.draft,
                      frames: event.target.value,
                    })
                  }
                />
                <Textarea
                  label="Reference string"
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
          <Button
            type="submit"
            form="experiment-configuration"
            disabled={state.busy}
          >
            Compare algorithms
          </Button>
        }
        summary={
          <p role="status" aria-live="polite">
            {status}
          </p>
        }
        comparisonResults={
          comparison && <ExperimentResults comparison={comparison} />
        }
      />
    </div>
  );
}
