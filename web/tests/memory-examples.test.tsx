import { reveal } from './reveal-details';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MemoryScreen } from '../src/memory/screen';
import { createMemoryStore } from '../src/memory/store';
import { parseDraft } from '../src/memory/draft';
import {
  memoryExampleConfigurations,
  memoryExamples,
  type MemoryExampleId,
} from '../src/memory/examples';
import type {
  MemoryRunResult,
  MemoryWorkload,
} from '../src/types/generated/inputs';

const worker = vi.hoisted(() => ({ execute: vi.fn(), dispose: vi.fn() }));
vi.mock('../src/validation/client', () => ({
  ValidationWorkerClient: class {
    executeMemory = worker.execute;
    dispose = worker.dispose;
  },
}));
const completed: MemoryRunResult = {
  status: 'completed',
  result: {
    events: [1, 2, 3, 1, 4, 2, 5].map((page, referenceIndex) => ({
      referenceIndex,
      page,
      frameIndex: [0, 1, 2, 0, 0, 1, 1][referenceIndex],
      outcome: referenceIndex === 3 || referenceIndex === 5 ? 'hit' : 'fault',
      evictedPage: referenceIndex === 4 ? 1 : referenceIndex === 6 ? 2 : null,
    })),
    finalFrames: [
      { frameIndex: 0, page: 4 },
      { frameIndex: 1, page: 5 },
      { frameIndex: 2, page: 3 },
    ],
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
beforeEach(() => {
  worker.execute.mockReset().mockResolvedValue(completed);
  worker.dispose.mockReset();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.useRealTimers());
const button = (name: string) => screen.getByRole('button', { name });
const status = () =>
  screen.getByRole('status', { name: 'Example configuration status' });
function choose(id: MemoryExampleId) {
  fireEvent.change(screen.getByLabelText('Page replacement example'), {
    target: { value: id },
  });
}
function load(id: MemoryExampleId) {
  choose(id);
  fireEvent.click(button('Apply to inputs'));
  if (vi.isFakeTimers()) act(() => vi.advanceTimersByTime(16));
}
function edit(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
async function run() {
  await act(async () => fireEvent.click(button('Run simulation')));
}
const cases: { id: MemoryExampleId; input: MemoryWorkload }[] = [
  {
    id: 'repeated-working-set',
    input: {
      algorithm: { type: 'lru' },
      frameCount: 3,
      references: [1, 2, 3, 1, 2, 3, 1, 2, 3],
    },
  },
  {
    id: 'fifo-versus-recency',
    input: {
      algorithm: { type: 'lru' },
      frameCount: 3,
      references: [1, 2, 3, 1, 4],
    },
  },
  {
    id: 'optimal-future-knowledge',
    input: {
      algorithm: { type: 'optimal' },
      frameCount: 3,
      references: [1, 2, 3, 4, 1, 2],
    },
  },
  {
    id: 'clock-second-chances',
    input: {
      algorithm: { type: 'clock' },
      frameCount: 3,
      references: [1, 2, 3, 1, 4, 2, 5],
    },
  },
  {
    id: 'belady-three-frames',
    input: {
      algorithm: { type: 'fifo' },
      frameCount: 3,
      references: [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5],
    },
  },
  {
    id: 'belady-four-frames',
    input: {
      algorithm: { type: 'fifo' },
      frameCount: 4,
      references: [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5],
    },
  },
];

test.each(cases)(
  '$id loads exact editable inputs; execution requires Run',
  async ({ id, input }) => {
    render(
      <StrictMode>
        <MemoryScreen />
      </StrictMode>,
    );
    const original = structuredClone(memoryExampleConfigurations);
    load(id);
    expect(worker.execute).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Ready to run' })).toBeVisible();
    expect(
      screen.queryByRole('region', { name: 'Completed-run results' }),
    ).not.toBeInTheDocument();
    expect(status()).toHaveTextContent(
      `Loaded example: ${memoryExamples.find((example) => example.id === id)!.label}.`,
    );
    for (const [label, value] of [
      ['Replacement algorithm', input.algorithm.type],
      ['Number of page frames', String(input.frameCount)],
      ['Reference string', input.references.join(', ')],
    ]) {
      expect(screen.getByLabelText(label)).toHaveValue(value);
      expect(screen.getByLabelText(label)).toBeEnabled();
    }
    // Check submission separately from real-engine browser assertions.
    worker.execute.mockReturnValueOnce(new Promise<MemoryRunResult>(() => {}));
    await run();
    expect(worker.execute).toHaveBeenCalledExactlyOnceWith(input, {
      outputMode: 'trace',
    });
    expect(status()).not.toHaveTextContent('Modified');
    expect(memoryExampleConfigurations).toEqual(original);
  },
);

test('preview preserves manual configuration and results and explains replacing inputs', async () => {
  render(<MemoryScreen />);
  await run();
  choose('optimal-future-knowledge');
  expect(status()).toHaveTextContent('Using the values in Simulation inputs.');
  expect(screen.getByLabelText('Replacement algorithm')).toHaveValue('fifo');
  expect(
    reveal(screen.getByRole('region', { name: 'Completed-run results' })),
  ).toBeVisible();
  expect(reveal(screen.getByText(memoryExamples[2].description))).toBeVisible();
  expect(
    screen.getByText(memoryExamples[2].observation, { exact: false }),
  ).toBeVisible();
  expect(button('Apply to inputs')).toHaveAccessibleDescription(
    /Applies this preset to Simulation inputs and clears previous results/,
  );
  expect(worker.execute).toHaveBeenCalledTimes(1);
});

test('loading stops playback, clears prior results and inspection, and retains speed', async () => {
  vi.useFakeTimers();
  render(<MemoryScreen />);
  await run();
  fireEvent.click(button('Reference 3, page 1: Hit'));
  edit('Playback speed', '2');
  fireEvent.click(button('Play'));
  expect(vi.getTimerCount()).toBe(1);
  load('fifo-versus-recency');
  expect(vi.getTimerCount()).toBe(0);
  act(() => vi.advanceTimersByTime(5000));
  expect(button('Play')).toBeDisabled();
  expect(
    screen.queryByRole('region', { name: 'Completed-run results' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('region', { name: 'Frame inspection' }),
  ).not.toBeInTheDocument();
  expect(screen.getByText('Initial state', { exact: true })).toBeVisible();
  expect(screen.getByLabelText('Playback speed')).toHaveValue('2');
  expect(worker.execute).toHaveBeenCalledTimes(1);
});

test.each([
  ['Replacement algorithm', 'fifo'],
  ['Number of page frames', '9'],
  ['Reference string', '9, 8, 7'],
])(
  'editing %s marks modified; reloading restores the original',
  (label, value) => {
    render(<MemoryScreen />);
    load('repeated-working-set');
    edit(label, value);
    expect(status()).toHaveTextContent(
      'Modified from example: Repeated working set.',
    );
    choose('belady-four-frames');
    expect(status()).toHaveTextContent(
      'Modified from example: Repeated working set.',
    );
    load('repeated-working-set');
    expect(status()).toHaveTextContent(
      /^Loaded example: Repeated working set\.$/,
    );
    expect(screen.getByLabelText('Replacement algorithm')).toHaveValue('lru');
    expect(screen.getByLabelText('Number of page frames')).toHaveValue('3');
    expect(screen.getByLabelText('Reference string')).toHaveValue(
      '1, 2, 3, 1, 2, 3, 1, 2, 3',
    );
    expect(worker.execute).not.toHaveBeenCalled();
  },
);

test('reloading clears invalid input and validation errors', async () => {
  render(<MemoryScreen />);
  load('repeated-working-set');
  edit('Reference string', '1,,2');
  await run();
  expect(screen.getByRole('alert')).toBeVisible();
  load('repeated-working-set');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Reference string')).not.toHaveAttribute(
    'aria-invalid',
  );
  expect(worker.execute).not.toHaveBeenCalled();
});

test.each(['completed', 'failed', 'malformed', 'rejected'] as const)(
  'stale %s response cannot restore replaced results or disturb a new run',
  async (outcome) => {
    const store = createMemoryStore();
    let resolve!: (result: MemoryRunResult) => void;
    let reject!: (error: Error) => void;
    const old = store.getState().run(
      () =>
        new Promise((yes, no) => {
          resolve = yes;
          reject = no;
        }),
    );
    store.getState().loadExample('repeated-working-set');
    expect(store.getState().status).toBe('idle');
    let finish!: (result: MemoryRunResult) => void;
    const fresh = store.getState().run(
      () =>
        new Promise((yes) => {
          finish = yes;
        }),
    );
    if (outcome === 'rejected') reject(new Error('old request'));
    else
      resolve(
        outcome === 'completed'
          ? completed
          : outcome === 'failed'
            ? { status: 'failed', error: { type: 'allocationFailed' } }
            : { status: 'malformed', error: { message: 'old input' } },
      );
    await old;
    expect(store.getState().status).toBe('running');
    expect(store.getState().completed).toBeUndefined();
    expect(store.getState().error).toBeUndefined();
    finish(completed);
    await fresh;
    expect(store.getState().completed?.configuration).toEqual(
      memoryExampleConfigurations['repeated-working-set'],
    );
    expect(store.getState().selectedReference).toBeNull();
    expect(store.getState().playing).toBe(false);
  },
);

test('loading during a pending UI request enables Run and ignores the old result', async () => {
  let resolve!: (result: MemoryRunResult) => void;
  worker.execute.mockReturnValue(
    new Promise<MemoryRunResult>((yes) => {
      resolve = yes;
    }),
  );
  render(<MemoryScreen />);
  fireEvent.click(button('Run simulation'));
  expect(button('Run simulation')).toBeDisabled();
  load('belady-four-frames');
  expect(button('Run simulation')).toBeEnabled();
  await act(async () => resolve(completed));
  expect(
    screen.queryByRole('region', { name: 'Completed-run results' }),
  ).not.toBeInTheDocument();
  expect(status()).toHaveTextContent(
    'Loaded example: Belady’s anomaly — 4 frames.',
  );
});

test('conversions round-trip exact generated inputs and edits do not change curated data', () => {
  const store = createMemoryStore();
  const original = structuredClone(memoryExampleConfigurations);
  for (const { id, input } of cases) {
    store.getState().loadExample(id);
    expect(parseDraft(store.getState().draft)).toEqual({ input });
    store.getState().edit((draft) => ({ ...draft, references: '99' }));
    store.getState().loadExample(id);
    expect(parseDraft(store.getState().draft)).toEqual({ input });
    expect(store.getState().exampleModified).toBe(false);
  }
  expect(memoryExampleConfigurations).toEqual(original);
});
