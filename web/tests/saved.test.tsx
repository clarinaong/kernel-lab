import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { createExperimentStore } from '../src/experiments/store';
import { createSavedRecord, inspectRecord } from '../src/saved/records';
import { ExperimentStorage, storageMessage } from '../src/saved/storage';
import { SaveControls } from '../src/saved/save-controls';
import { SavedExperimentsScreen } from '../src/saved/screen';
import { validateRestoredInputs } from '../src/saved/restore';
import { sample } from './fixtures/cpu-run';
import type { SavedRecord } from '../src/saved/records';
const cpu = {
  status: 'completed' as const,
  result: { ...sample().result, trace: null },
};
const memory = {
  status: 'completed' as const,
  result: {
    events: null,
    finalFrames: [],
    metrics: {
      processedReferences: 7,
      hits: 2,
      faults: 5,
      evictions: 2,
      hitRate: 2 / 7,
      faultRate: 5 / 7,
    },
  },
};
function client() {
  return {
    executeCpu: vi.fn().mockResolvedValue(cpu),
    executeMemory: vi.fn().mockResolvedValue(memory),
    cancelExecutions: vi.fn().mockResolvedValue(undefined),
  };
}
async function record(module: 'cpu' | 'memory' = 'cpu', sweep = false) {
  const store = createExperimentStore();
  store.getState().switchModule(module);
  if (sweep) store.getState().setExperimentMode('sweep');
  await store.getState().run(client());
  return { store, saved: createSavedRecord(store.getState(), '  Study  ') };
}
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((r, j) => {
    resolve = r;
    reject = j;
  });
  return { promise, resolve, reject };
}
for (const module of ['cpu', 'memory'] as const)
  for (const sweep of [false, true]) {
    test(`${module} ${sweep ? 'sweep' : 'comparison'} immutable record restores results/configuration without execution`, async () => {
      const { store, saved } = await record(module, sweep);
      const original = structuredClone(saved);
      expect(inspectRecord(saved).record).toEqual(saved);
      store
        .getState()
        .editSweep({ parameter: 'overhead', start: '9', end: '10', step: '1' });
      expect(saved).toEqual(original);
      store.getState().restore(saved);
      const config = store.getState()[module];
      expect(config.comparison?.snapshot).toEqual(saved.comparison.snapshot);
      expect(config.comparison?.rows).toEqual(saved.comparison.rows);
      expect(config.comparison?.saved).toEqual({
        name: 'Study',
        timestamp: saved.createdAt,
      });
      expect(store.getState().busy).toBe(false);
      const next = client();
      await store.getState().run(next);
      const inputs = (
        module === 'cpu' ? next.executeCpu : next.executeMemory
      ).mock.calls.map((args) => args[0]);
      expect(inputs).toEqual(saved.comparison.snapshot.inputs);
      expect(store.getState()[module].comparison?.saved).toBeUndefined();
    });
  }
test('generated CPU and memory metadata and original materialization survive restoration', async () => {
  for (const module of ['cpu', 'memory'] as const) {
    const store = createExperimentStore();
    store.getState().switchModule(module);
    store.getState().setInputMode('generated');
    const workload =
      module === 'cpu'
        ? {
            config: {
              preset: 'mixedBurstLengths' as const,
              seed: 42,
              processCount: 1,
            },
            processes: [{ id: 'P1', arrivalTime: 8, cpuBurst: 9 }],
            generatorVersion: 'generator-v1',
            presetVersion: 'preset-v1',
          }
        : {
            config: { seed: 42, referenceCount: 3, pageCount: 10 },
            references: [8, 1, 8],
            generatorVersion: 'generator-v1',
          };
    await store.getState().generate({
      generateCpuPreset: vi
        .fn()
        .mockResolvedValue({ status: 'completed', result: workload }),
      generateMemory: vi
        .fn()
        .mockResolvedValue({ status: 'completed', result: workload }),
    } as never);
    store.getState().setExperimentMode('sweep');
    await store.getState().run(client());
    const saved = createSavedRecord(store.getState(), 'Generated');
    const target = createExperimentStore();
    target.getState().restore(saved);
    expect(target.getState()[module].materialized?.workload).toEqual(workload);
    expect(target.getState()[module].comparison?.snapshot.provenance).toEqual(
      saved.comparison.snapshot.provenance,
    );
    expect(target.getState()[module].generator).toEqual(
      store.getState()[module].generator,
    );
  }
});
test('name validation, terminal-only saves, new IDs, and omission of runtime state', async () => {
  const { store, saved } = await record();
  expect(() => createSavedRecord(store.getState(), ' \n ')).toThrow('name');
  expect(createSavedRecord(store.getState(), 'Study').id).not.toBe(saved.id);
  expect(saved.comparison).not.toHaveProperty('progress');
  expect(saved.comparison).not.toHaveProperty('activeJob');
  expect(saved.comparison).not.toHaveProperty('id');
  const pending = deferred<typeof cpu>();
  const c = client();
  c.executeCpu.mockReturnValue(pending.promise);
  const run = store.getState().run(c);
  expect(() => createSavedRecord(store.getState(), 'Pending')).toThrow(
    'finish',
  );
  await store.getState().cancel();
  pending.resolve(cpu);
  await run;
});
test('cancelled/failed records retain missing results and restore without stale responses', async () => {
  const { saved } = await record('cpu', true);
  saved.comparison.status = 'cancelled';
  saved.comparison.rows[1] = {
    ...saved.comparison.rows[1],
    status: 'cancelled',
    cpu: undefined,
  };
  for (const row of saved.comparison.rows.slice(2)) {
    row.status = 'not run';
    delete row.cpu;
  }
  expect(inspectRecord(saved).record).toBeDefined();
  const target = createExperimentStore();
  const pending = deferred<typeof cpu>();
  const c = client();
  c.executeCpu.mockReturnValue(pending.promise);
  const run = target.getState().run(c);
  target.getState().restore(saved);
  pending.resolve(cpu);
  await run;
  expect(c.cancelExecutions).toHaveBeenCalledOnce();
  expect(target.getState().cpu.comparison?.status).toBe('cancelled');
  expect(target.getState().cpu.comparison?.rows).toEqual(saved.comparison.rows);
  target.getState().editCpu({ ...target.getState().cpu.draft, overhead: '4' });
  expect(target.getState().cpu.comparison).toBeUndefined();
});
test.each([
  (r: SavedRecord) => {
    r.formatVersion = 9 as 1;
  },
  (r: SavedRecord) => {
    r.comparison.rows[0].cpu!.waiting.mean = NaN;
  },
  (r: SavedRecord) => {
    r.comparison.rows[0].cpu!.cpuUtilization = 2;
  },
  (r: SavedRecord) => {
    r.comparison.rows[0].status = 'running';
  },
  (r: SavedRecord) => {
    r.comparison.rows[0].policy = 'fifo';
  },
  (r: SavedRecord) => {
    r.comparison.rows.pop();
  },
  (r: SavedRecord) => {
    r.comparison.status = 'cancelled';
    r.comparison.rows[0].status = 'not run';
  },
  (r: SavedRecord) => {
    r.comparison.snapshot.inputs = Array(101).fill(
      r.comparison.snapshot.inputs[0],
    );
  },
  (r: SavedRecord) => {
    const s = r.comparison.snapshot;
    if (s.module === 'cpu')
      s.inputs[0].processes = Array(10001).fill({
        id: 'P',
        arrivalTime: 0,
        cpuBurst: 1,
      });
  },
  (r: SavedRecord) => {
    r.name = ' ';
  },
])('rejects corrupt/unsupported data independently %#', async (mutate) => {
  const { saved } = await record();
  mutate(saved);
  expect(inspectRecord(saved).error).toBeTruthy();
});
test('Rust validation runs for all inputs without executing or regenerating; rejects unsupported restored input', async () => {
  const { saved } = await record('memory', true);
  const client = {
    validateCpuInput: vi.fn(),
    validateMemoryInput: vi.fn().mockResolvedValue({ status: 'valid' }),
  };
  await validateRestoredInputs(saved, client);
  expect(client.validateMemoryInput).toHaveBeenCalledTimes(
    saved.comparison.rows.length,
  );
  client.validateMemoryInput.mockResolvedValue({ status: 'malformed' });
  await expect(validateRestoredInputs(saved, client)).rejects.toThrow(
    'no longer pass',
  );
  saved.configuration.settings.frames = '99'; // swept frames are intentionally ignored
  client.validateMemoryInput.mockResolvedValue({ status: 'valid' });
  await validateRestoredInputs(saved, client);
});
test('configuration mismatch is rejected before altering current state', async () => {
  const { saved } = await record();
  saved.configuration.settings.overhead = '99';
  const target = createExperimentStore();
  const initial = target.getState();
  expect(() => target.getState().restore(saved)).toThrow('does not match');
  expect(target.getState()).toBe(initial);
});
test('save submission lock, completion acknowledgement, and retry preserve current results', async () => {
  const { store } = await record();
  const pending = deferred<void>();
  const storage = new ExperimentStorage();
  const save = vi.spyOn(storage, 'save').mockReturnValue(pending.promise);
  render(<SaveControls store={store} storage={storage} />);
  fireEvent.change(screen.getByLabelText('Experiment name'), {
    target: { value: 'My run' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save experiment' }));
  expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
  expect(screen.queryByText(/Saved “/)).not.toBeInTheDocument();
  expect(save).toHaveBeenCalledOnce();
  await act(async () =>
    pending.reject(new DOMException('full', 'QuotaExceededError')),
  );
  expect(screen.getByRole('alert')).toHaveTextContent('storage is full');
  expect(store.getState().cpu.comparison?.status).toBe('success');
  save.mockResolvedValue(undefined);
  fireEvent.click(screen.getByRole('button', { name: 'Save experiment' }));
  expect(await screen.findByText(/Saved “My run” locally/)).toBeVisible();
});
test('list errors keep records visible and deletion requires inline confirmation and transaction success', async () => {
  const { saved } = await record();
  const storage = new ExperimentStorage();
  vi.spyOn(storage, 'list').mockResolvedValue([
    { key: saved.id, record: saved },
    { key: 'corrupt', error: 'Unsupported version' },
  ]);
  const remove = vi
    .spyOn(storage, 'delete')
    .mockRejectedValue(new Error('Transaction failed'));
  render(<SavedExperimentsScreen storage={storage} onOpen={vi.fn()} />);
  expect(await screen.findByRole('heading', { name: 'Study' })).toBeVisible();
  expect(screen.getByText('Unsupported version')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Delete Study' }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Transaction failed',
  );
  expect(screen.getByRole('heading', { name: 'Study' })).toBeVisible();
  remove.mockResolvedValue(undefined);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
  await waitFor(() =>
    expect(
      screen.queryByRole('heading', { name: 'Study' }),
    ).not.toBeInTheDocument(),
  );
  expect(screen.getByText('Unsupported version')).toBeVisible();
});
test('unavailable storage and error messages never imply a successful temporary save', async () => {
  await expect(new ExperimentStorage(() => undefined).list()).rejects.toThrow(
    'unavailable',
  );
  expect(storageMessage(new DOMException('denied', 'SecurityError'))).toContain(
    'unavailable',
  );
});

test('restoration invalidates a pending generated workload response', async () => {
  const { saved } = await record();
  const target = createExperimentStore();
  target.getState().setInputMode('generated');
  const pending = deferred<{
    status: 'completed';
    result: {
      config: {
        preset: 'mixedBurstLengths';
        seed: number;
        processCount: number;
      };
      generatorVersion: string;
      presetVersion: string;
      processes: [];
    };
  }>();
  const generate = target.getState().generate({
    generateCpuPreset: vi.fn().mockReturnValue(pending.promise),
  } as never);
  target.getState().restore(saved);
  pending.resolve({
    status: 'completed',
    result: {
      config: { preset: 'mixedBurstLengths', seed: 1, processCount: 0 },
      generatorVersion: 'v1',
      presetVersion: 'v1',
      processes: [],
    },
  });
  await generate;
  expect(target.getState().cpu.inputMode).toBe('manual');
  expect(target.getState().cpu.comparison?.rows).toEqual(saved.comparison.rows);
  expect(target.getState().cpu.materialized).toBeUndefined();
});

test('a late list refresh cannot publish after the saved page unmounts', async () => {
  const { saved } = await record();
  const storage = new ExperimentStorage();
  const pending = deferred<Awaited<ReturnType<ExperimentStorage['list']>>>();
  vi.spyOn(storage, 'list')
    .mockResolvedValueOnce([{ key: saved.id, record: saved }])
    .mockReturnValueOnce(pending.promise);
  const onOpen = vi.fn();
  const view = render(
    <SavedExperimentsScreen storage={storage} onOpen={onOpen} />,
  );
  await screen.findByRole('heading', { name: 'Study' });
  fireEvent.click(
    screen.getByRole('button', { name: 'Refresh saved experiments' }),
  );
  expect(screen.getByRole('button', { name: 'Open Study' })).toBeDisabled();
  view.unmount();
  await act(async () => pending.resolve([]));
  expect(onOpen).not.toHaveBeenCalled();
});

test('Round Robin quantum saves effective jobs while retaining empty unrelated selections and hidden drafts', async () => {
  const store = createExperimentStore();
  store.getState().select('cpu', []);
  store.getState().setExperimentMode('sweep');
  store
    .getState()
    .editSweep({ parameter: 'quantum', start: '1', end: '3', step: '1' });
  store.getState().editCpu({ ...store.getState().cpu.draft, quantum: '' });
  await store.getState().run(client());
  const saved = createSavedRecord(store.getState(), 'Quantum');
  expect(saved.configuration.selected).toEqual([]);
  expect(saved.comparison.rows.map((row) => row.policy)).toEqual([
    'roundRobin',
    'roundRobin',
    'roundRobin',
  ]);
  const target = createExperimentStore();
  target.getState().restore(saved);
  expect(target.getState().cpu.selected).toEqual([]);
  expect(target.getState().cpu.draft.quantum).toBe('');
});

test('sparse arrays and unexpected trace fields are rejected', async () => {
  const { saved } = await record();
  const sparse = structuredClone(saved);
  delete sparse.comparison.rows[0];
  expect(inspectRecord(sparse).error).toBeTruthy();
  const trace = { ...saved, comparison: { ...saved.comparison, trace: [] } };
  expect(inspectRecord(trace).error).toBeTruthy();
});

test('restores a full-size memory workload across the maximum sweep values with shared immutable inputs', async () => {
  const store = createExperimentStore();
  store.getState().switchModule('memory');
  store.getState().editMemory({
    policy: 'fifo',
    frames: '3',
    references: Array(100_000).fill('1').join(','),
  });
  store.getState().setExperimentMode('sweep');
  store.getState().select('memory', ['fifo']);
  store
    .getState()
    .editSweep({ parameter: 'frames', start: '1', end: '32', step: '1' });
  const failed = client();
  failed.executeMemory.mockResolvedValue({
    status: 'failed',
    error: { type: 'executionLimitExceeded' },
  });
  await store.getState().run(failed);
  const saved = createSavedRecord(store.getState(), 'Large range');
  const target = createExperimentStore();
  target.getState().restore(saved);
  const snapshot = target.getState().memory.comparison!.snapshot;
  if (snapshot.module !== 'memory') throw new Error('Expected memory');
  expect(snapshot.inputs).toHaveLength(32);
  expect(Object.isFrozen(snapshot.inputs[0].references)).toBe(true);
  expect(snapshot.inputs[31].references).toBe(snapshot.inputs[0].references);
});
