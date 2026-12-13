import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { createExperimentStore } from '../src/experiments/store';
import { createSavedRecord } from '../src/saved/records';
import {
  exportSnapshot,
  serializeJson,
  serializeCsv,
  csvCell,
} from '../src/exports/serialize';
import { exportFilename, downloadFile } from '../src/exports/download';
import { ExportControls } from '../src/exports/controls';
import { sample } from './fixtures/cpu-run';
import { parseCsv } from './fixtures/csv';

const time = new Date('2026-12-13T15:16:17.123Z');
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
async function experiment(
  module: 'cpu' | 'memory' = 'cpu',
  sweep = false,
  generated = false,
) {
  const store = createExperimentStore();
  store.getState().switchModule(module);
  if (generated) {
    store.getState().setInputMode('generated');
    const result =
      module === 'cpu'
        ? {
            config: { preset: 'mixedBurstLengths', seed: 42, processCount: 3 },
            generatorVersion: 'g1',
            presetVersion: 'p1',
            processes: [{ id: 'P1', arrivalTime: 1, cpuBurst: 3 }],
          }
        : {
            config: { seed: 42, referenceCount: 3, pageCount: 8 },
            generatorVersion: 'g1',
            references: [7, 0, 7],
          };
    await store.getState().generate({
      generateCpuPreset: vi
        .fn()
        .mockResolvedValue({ status: 'completed', result }),
      generateMemory: vi
        .fn()
        .mockResolvedValue({ status: 'completed', result }),
    } as never);
  }
  if (sweep) store.getState().setExperimentMode('sweep');
  await store.getState().run(client());
  const comparison = store.getState()[module].comparison!;
  return { store, comparison, data: exportSnapshot(comparison, 'Study', time) };
}
for (const module of ['cpu', 'memory'] as const)
  for (const sweep of [false, true])
    for (const generated of [false, true]) {
      test(`JSON and CSV preserve ${module} ${sweep ? 'sweep' : 'comparison'} ${generated ? 'generated' : 'manual'} results`, async () => {
        const { comparison, data } = await experiment(module, sweep, generated);
        const parsed = JSON.parse(serializeJson(data));
        expect(parsed.exportFormatVersion).toBe(1);
        expect(parsed.exportedAt).toBe(time.toISOString());
        expect(parsed.configuration).toEqual(comparison.configuration);
        expect(
          parsed.jobs.map((job: { result: unknown }) => job.result),
        ).toEqual(comparison.rows);
        const original = comparison.snapshot;
        expect(parsed.workload).toEqual(
          original.module === 'cpu'
            ? { processes: original.inputs[0].processes }
            : { references: original.inputs[0].references },
        );
        for (const [index, job] of data.jobs.entries())
          expect({ ...data.workload, ...job.input }).toEqual(
            original.inputs[index],
          );
        expect(data.inputMode).toBe(generated ? 'generated' : 'manual');
        expect(data.generation?.generatorVersion).toBe(
          generated ? 'g1' : undefined,
        );
        expect(data.sweep).toEqual(comparison.snapshot.sweep);
        const [headers, ...rows] = parseCsv(serializeCsv(data));
        expect(rows).toHaveLength(comparison.rows.length);
        expect(new Set(headers).size).toBe(headers.length);
        expect(rows.every((r) => r.length === headers.length)).toBe(true);
        const column = (key: string) => rows[0][headers.indexOf(key)];
        expect(column('workload_source')).toBe(
          generated ? 'generated' : 'manual',
        );
        expect(column('seed')).toBe(generated ? '42' : '');
        expect(
          column(
            module === 'cpu' ? 'mean_waiting_ticks' : 'fault_rate_fraction',
          ),
        ).toBe(
          String(
            module === 'cpu'
              ? comparison.rows[0].cpu!.waiting.mean
              : comparison.rows[0].memory!.faultRate,
          ),
        );
        expect(column('engine_version')).toBe('');
        expect(parsed.engineVersion).toBeNull();
        expect(parsed).not.toHaveProperty('id');
        expect(parsed).not.toHaveProperty('progress');
        expect(parsed).not.toHaveProperty('trace');
      });
    }
test('displayed snapshots retain exact run configuration after later draft edits and save/restore', async () => {
  const { store, comparison, data } = await experiment('cpu', true, true);
  const saved = createSavedRecord(store.getState(), 'Study');
  const original = serializeJson(data);
  store
    .getState()
    .editSweep({ parameter: 'quantum', start: '3', end: '5', step: '1' });
  store
    .getState()
    .editCpu({ ...store.getState().cpu.draft, overhead: '999', quantum: '99' });
  expect(serializeJson(exportSnapshot(comparison, 'Study', time))).toBe(
    original,
  );
  expect(store.getState().cpu.comparison).toBeUndefined();
  store.getState().restore(saved);
  expect(
    serializeJson(
      exportSnapshot(store.getState().cpu.comparison!, 'Study', time),
    ),
  ).toBe(original);
});
test('nondivisible sweep endpoints and every policy-specific setting remain exact', async () => {
  const store = createExperimentStore();
  store.getState().setExperimentMode('sweep');
  store.getState().select('cpu', ['roundRobin', 'mlfq']);
  store
    .getState()
    .editSweep({ parameter: 'overhead', start: '0', end: '5', step: '2' });
  store.getState().editCpu({
    ...store.getState().cpu.draft,
    quantum: '7',
    quantums: '3, 9',
    boost: '20',
  });
  await store.getState().run(client());
  const data = exportSnapshot(store.getState().cpu.comparison!, '', time);
  expect(data.configuration.sweep).toEqual({
    parameter: 'overhead',
    start: '0',
    end: '5',
    step: '2',
  });
  expect(data.sweep?.values).toEqual([0, 2, 4]);
  expect(data).not.toHaveProperty('name');
  const [headers, ...rows] = parseCsv(serializeCsv(data));
  expect(rows[0][headers.indexOf('round_robin_quantum_ticks')]).toBe('7');
  expect(rows[1][headers.indexOf('mlfq_queue_quantums_ticks')]).toBe('3;9');
  expect(rows[1][headers.indexOf('mlfq_boost_interval_ticks')]).toBe('20');
  expect(rows[0][headers.indexOf('sweep_unit')]).toBe('simulated ticks');
});
test('failed/not-run jobs retain readable errors and empty metrics rather than zeros', async () => {
  const store = createExperimentStore();
  const c = client();
  c.executeCpu.mockRejectedValue(new Error('=broken, "job"\ntry again'));
  await store.getState().run(c);
  const comparison = store.getState().cpu.comparison!;
  const data = exportSnapshot(comparison, '=SUM(1,2)\n"Study"', time);
  expect(data.status).toBe('partial failure');
  expect(data.jobs.map((j) => j.result.status)).toEqual(['failed', 'not run']);
  const [headers, ...rows] = parseCsv(serializeCsv(data));
  expect(rows[0][headers.indexOf('name')]).toBe('\'=SUM(1,2)\n"Study"');
  expect(rows[0][headers.indexOf('error')]).toBe(
    'Worker failure: =broken, "job"\ntry again',
  );
  expect(rows[0][headers.indexOf('mean_waiting_ticks')]).toBe('');
  expect(rows[1][headers.indexOf('context_switch_count')]).toBe('');
  expect(JSON.parse(serializeJson(data)).name).toBe('=SUM(1,2)\n"Study"');
});
test('cancelled jobs and missing empty-workload latencies are explicit', async () => {
  const { comparison } = await experiment('memory', true);
  const cancelled = structuredClone(comparison);
  cancelled.status = 'cancelled';
  cancelled.rows[1].status = 'cancelled';
  delete cancelled.rows[1].memory;
  for (const row of cancelled.rows.slice(2)) {
    row.status = 'not run';
    delete row.memory;
  }
  const data = exportSnapshot(cancelled, '', time);
  expect(JSON.parse(serializeJson(data)).jobs[1].result.status).toBe(
    'cancelled',
  );
  const [headers, ...rows] = parseCsv(serializeCsv(data));
  expect(rows[1][headers.indexOf('fault_rate_fraction')]).toBe('');
  const { comparison: empty } = await experiment();
  const copy = structuredClone(empty);
  copy.rows[0].cpu!.waiting = { mean: null, p50: null, p95: null };
  const [columns, row] = parseCsv(serializeCsv(exportSnapshot(copy, '', time)));
  expect(row[columns.indexOf('mean_waiting_ticks')]).toBe('');
});
test.each([NaN, Infinity, -Infinity])(
  'rejects nonfinite results %s before either export',
  async (value) => {
    const { comparison, data } = await experiment();
    const invalid = structuredClone(comparison);
    invalid.rows[0].cpu!.throughput = value;
    expect(() => exportSnapshot(invalid, '', time)).toThrow(/nonfinite/);
    data.jobs[0].result.cpu!.throughput = value;
    expect(() => serializeJson(data)).toThrow(/nonfinite/);
    expect(() => serializeCsv(data)).toThrow(/nonfinite/);
  },
);
test('unsupported data and active comparisons fail explicitly', async () => {
  const { comparison, data } = await experiment();
  expect(() => exportSnapshot({ ...comparison, status: 'running' })).toThrow(
    'unsupported',
  );
  expect(() =>
    exportSnapshot({ ...comparison, configuration: undefined }),
  ).toThrow('captured configuration');
  expect(() =>
    serializeJson({ ...data, exportFormatVersion: 99 as 1 }),
  ).toThrow('Unsupported');
  expect(() => serializeCsv({ ...data, exportFormatVersion: 99 as 1 })).toThrow(
    'Unsupported',
  );
});
test('CSV quoting, formula protection, full precision and decimal notation are locale independent', () => {
  for (const text of [
    '=1+1',
    '+SUM(A1)',
    '-2+3',
    '@formula',
    '  =cmd',
    '\tname',
    '\r=cmd',
    '\nname',
  ])
    expect(parseCsv(`${csvCell(text)}\r\n`)[0][0]).toBe(`'${text}`);
  for (const text of ['a,b', 'a"b', 'a\nb', 'a\r\nb', 'normal', 'éΩ'])
    expect(parseCsv(`${csvCell(text)}\r\n`)[0][0]).toBe(text);
  expect(csvCell(-42)).toBe('-42');
  expect(csvCell(1234.56789012345)).toBe('1234.56789012345');
  expect(csvCell(1e-7)).toBe('0.0000001');
  expect(csvCell(1.23e21)).toBe('1230000000000000000000');
  expect(csvCell(null)).toBe('');
});
test('filenames identify module/time and sanitize traversal, Unicode, and oversized names', () => {
  expect(
    exportFilename('cpu', time.toISOString(), 'json', '../../Study / "A"'),
  ).toBe('kernellab-cpu-Study-A-2026-12-13T15-16-17-123Z.json');
  expect(exportFilename('memory', time.toISOString(), 'csv', '東京')).toBe(
    'kernellab-memory-2026-12-13T15-16-17-123Z.csv',
  );
  expect(
    exportFilename('cpu', time.toISOString(), 'json', 'X'.repeat(200)),
  ).toContain('X'.repeat(60) + '-2026');
});
function downloads() {
  const create = vi.fn().mockReturnValue('blob:local');
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    },
  );
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});
  return { create, revoke, click };
}
test('downloads use UTF-8 Blobs, initiate locally, remove links and release object URLs', async () => {
  vi.useFakeTimers();
  try {
    const d = downloads();
    downloadFile('é', 'study.csv', 'csv');
    expect(d.create.mock.calls[0][0].type).toBe('text/csv;charset=utf-8');
    expect(d.click).toHaveBeenCalledOnce();
    expect(document.querySelector('a[download]')).toBeNull();
    expect(d.revoke).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(d.revoke).toHaveBeenCalledWith('blob:local');
    d.click.mockImplementation(() => {
      throw new Error('download denied');
    });
    expect(() => downloadFile('{}', 'study.json', 'json')).toThrow('denied');
    expect(document.querySelector('a[download]')).toBeNull();
    await vi.runAllTimersAsync();
    expect(d.revoke).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
test('export controls disable active jobs, prevent duplicate preparation, and preserve results on failure/retry', async () => {
  const { comparison } = await experiment();
  const d = downloads();
  const view = render(
    <ExportControls comparison={{ ...comparison, status: 'running' }} />,
  );
  expect(screen.getByRole('button', { name: 'Export JSON' })).toBeDisabled();
  view.rerender(
    <ExportControls comparison={comparison} name="Study" executionActive />,
  );
  expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
  view.rerender(<ExportControls comparison={comparison} name="Study" />);
  d.create.mockImplementationOnce(() => {
    throw new Error('Blob denied');
  });
  fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }));
  expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Blob denied');
  expect(d.create).toHaveBeenCalledOnce();
  expect(comparison.status).toBe('success');
  fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
  await waitFor(() => expect(d.create).toHaveBeenCalledTimes(2));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  expect(d.revoke).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('seed-free generated patterns export original configuration and no invented seed', async () => {
  const store = createExperimentStore();
  store.getState().switchModule('memory');
  store.getState().setInputMode('generated');
  store.getState().editMemoryGenerator({
    ...store.getState().memory.generator,
    kind: 'repeated',
    pattern: '2, 9',
    referenceCount: '3',
  });
  await store.getState().generate({
    generateMemoryPattern: vi.fn().mockResolvedValue({
      status: 'completed',
      result: {
        config: { type: 'repeated', referenceCount: 3, pattern: [2, 9] },
        generatorVersion: 'memory-patterns-v1',
        references: [2, 9, 2],
      },
    }),
  } as never);
  await store.getState().run(client());
  const data = exportSnapshot(store.getState().memory.comparison!, '', time);
  expect(data.generation?.config).toEqual({
    type: 'repeated',
    referenceCount: 3,
    pattern: [2, 9],
  });
  const [headers, row] = parseCsv(serializeCsv(data));
  expect(row[headers.indexOf('generator')]).toBe('repeated');
  expect(row[headers.indexOf('seed')]).toBe('');
});
