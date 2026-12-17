import { reveal } from './reveal-details';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { MemoryScreen } from '../src/memory/screen';
import { initialDraft, MAX_REFERENCES, parseDraft } from '../src/memory/draft';
import { createMemoryStore } from '../src/memory/store';
import { FRAME_RENDER_LIMIT, MemoryResults } from '../src/memory/results';
import type { MemoryRunResult } from '../src/types/generated/inputs';

const clients = vi.hoisted(
  () =>
    [] as {
      executeMemory: ReturnType<typeof vi.fn>;
      dispose: ReturnType<typeof vi.fn>;
    }[],
);
vi.mock('../src/validation/client', () => ({
  ValidationWorkerClient: class {
    executeMemory = vi.fn().mockResolvedValue({
      status: 'malformed',
      error: { message: 'bad input' },
    });
    dispose = vi.fn();
    constructor() {
      clients.push(this);
    }
  },
}));
const completed: MemoryRunResult & { status: 'completed' } = {
  status: 'completed',
  result: {
    events: [],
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
function run() {
  fireEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
}
function edit(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
function deferred() {
  let resolve!: (result: MemoryRunResult) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<MemoryRunResult>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  clients.length = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

test.each(['1,2,3,1,4,2,5', '1 2 3 1 4 2 5', ' 1, 2\n3\t1 ,4 2,5 \n'])(
  'parses complete references with mixed separators: %j',
  (references) => {
    expect(
      parseDraft({ ...initialDraft(), references }).input?.references,
    ).toEqual([1, 2, 3, 1, 4, 2, 5]);
  },
);
test.each(['', ' \t\n'])(
  'blank references are empty workloads: %j',
  (references) => {
    expect(
      parseDraft({ ...initialDraft(), references }).input?.references,
    ).toEqual([]);
  },
);
test.each([',1', '1,', '1,,2', '1, ,2', ',', '1,\n,2'])(
  'rejects missing comma-separated entries: %j',
  (references) => {
    expect(parseDraft({ ...initialDraft(), references }).errors).toHaveProperty(
      '/references',
    );
  },
);
test.each([
  '-1',
  '1.5',
  '1e2',
  '0x10',
  '+1',
  '2.',
  'Infinity',
  'NaN',
  '1a',
  '9007199254740992',
])('rejects malformed or unsafe numeric tokens: %j', (value) => {
  expect(
    parseDraft({ ...initialDraft(), references: `1 ${value} 2` }).errors,
  ).toHaveProperty('/references');
  expect(
    parseDraft({ ...initialDraft(), frames: value }).errors,
  ).toHaveProperty('/frameCount');
});
test('blank frame counts are rejected, zero remains a Rust semantic check, and safe boundaries are preserved', () => {
  expect(parseDraft({ ...initialDraft(), frames: ' ' }).errors).toHaveProperty(
    '/frameCount',
  );
  expect(
    parseDraft({
      ...initialDraft(),
      frames: '0',
      references: '0 9007199254740991',
    }).input,
  ).toMatchObject({ frameCount: 0, references: [0, Number.MAX_SAFE_INTEGER] });
});
test('checks reference limit before constructing an oversized array without changing raw text', () => {
  const references = '0 '.repeat(MAX_REFERENCES + 1);
  const draft = { ...initialDraft(), references };
  expect(parseDraft(draft).errors?.['/references']).toContain('100,000');
  expect(draft.references).toBe(references);
  expect(
    parseDraft({ ...draft, references: '0 '.repeat(MAX_REFERENCES) }).input
      ?.references,
  ).toHaveLength(MAX_REFERENCES);
});

test('shows defaults without results, supports all policies and preserves raw text while editing', () => {
  render(<MemoryScreen />);
  expect(clients).toHaveLength(0);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Replacement algorithm')).toHaveValue('fifo');
  expect(screen.getByLabelText('Number of page frames')).toHaveValue('3');
  expect(screen.getByLabelText('Reference string')).toHaveValue(
    '1, 2, 3, 1, 4, 2, 5',
  );
  for (const policy of ['lru', 'optimal', 'clock', 'fifo']) {
    edit('Replacement algorithm', policy);
    expect(screen.getByLabelText('Replacement algorithm')).toHaveValue(policy);
  }
  edit('Number of page frames', '');
  edit('Reference string', '1, ,2\n');
  expect(screen.getByLabelText('Reference string')).toHaveValue('1, ,2\n');
  run();
  expect(clients).toHaveLength(0);
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Check the marked fields',
  );
  expect(screen.getByLabelText('Number of page frames')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(screen.getByLabelText('Reference string')).toHaveAccessibleDescription(
    expect.stringContaining('Enter a page between commas'),
  );
  expect(
    screen.getByText(/theoretical offline comparison baseline/),
  ).toBeVisible();
});

test('executes trace mode, displays Rust metrics and occupied frames, and invalidates immediately on edit', async () => {
  render(<MemoryScreen />);
  run();
  await act(async () => {});
  clients[0].executeMemory.mockResolvedValue(completed);
  await act(async () => run());
  expect(clients[0].executeMemory).toHaveBeenLastCalledWith(
    {
      algorithm: { type: 'fifo' },
      frameCount: 3,
      references: [1, 2, 3, 1, 4, 2, 5],
    },
    { outputMode: 'trace' },
  );
  const results = reveal(
    screen.getByRole('region', { name: 'Completed-run results' }),
  );
  expect(results).toHaveTextContent('28.57%');
  expect(results).toHaveTextContent('71.43%');
  expect(
    within(results).getByRole('table', { name: 'Final occupied frames' }),
  ).toBeVisible();
  expect(
    within(results)
      .getAllByRole('rowheader')
      .map((row) => row.textContent),
  ).toEqual(['0', '1', '2']);
  expect(
    within(results)
      .getAllByRole('cell')
      .map((cell) => cell.textContent),
  ).toEqual(['4', '5', '3']);
  edit('Reference string', '0');
  expect(
    screen.queryByRole('region', { name: 'Completed-run results' }),
  ).not.toBeInTheDocument();
});

test('disables duplicate submission, retains running edits, and ignores stale successes', async () => {
  const store = createMemoryStore();
  const pending = deferred();
  const execute = vi.fn(() => pending.promise);
  const running = store.getState().run(execute);
  await store.getState().run(execute);
  expect(execute).toHaveBeenCalledTimes(1);
  store.getState().edit((draft) => ({ ...draft, frames: '4' }));
  expect(store.getState().status).toBe('running');
  pending.resolve(completed);
  await running;
  expect(store.getState().completed).toBeUndefined();
  expect(store.getState().draft.frames).toBe('4');
  expect(store.getState().status).toBe('idle');
  await store.getState().run(async () => completed);
  expect(store.getState().completed?.configuration.frameCount).toBe(4);
});

test.each(['engine', 'worker'] as const)(
  'ignores stale %s errors and protects later runs after abandon',
  async (kind) => {
    const store = createMemoryStore();
    const pending = deferred();
    const running = store.getState().run(() => pending.promise);
    store.getState().edit((draft) => ({ ...draft, references: '0' }));
    if (kind === 'engine')
      pending.resolve({
        status: 'failed',
        error: { type: 'executionLimitExceeded' },
      });
    else pending.reject(new Error('failed'));
    await running;
    expect(store.getState().error).toBeUndefined();
    const old = deferred();
    const first = store.getState().run(() => old.promise);
    store.getState().abandon();
    await store.getState().run(async () => completed);
    old.resolve({ status: 'malformed', error: { message: 'stale' } });
    await first;
    expect(store.getState().completed?.result.metrics.hits).toBe(2);
  },
);

test('maps semantic field errors, separates limits from worker errors, and retries with a new worker', async () => {
  render(<MemoryScreen />);
  run();
  await act(async () => {});
  clients[0].executeMemory.mockResolvedValue({
    status: 'failed',
    error: {
      type: 'invalidInput',
      errors: [
        { field: '/frameCount', code: 'MustBePositive' },
        { field: '/references/1', code: 'ExceedsMaxSafeInteger' },
      ],
    },
  });
  await act(async () => run());
  expect(
    screen.getByLabelText('Number of page frames'),
  ).toHaveAccessibleDescription('Enter a frame count greater than zero.');
  expect(screen.getByLabelText('Reference string')).toHaveAccessibleDescription(
    expect.stringContaining('Reference 2:'),
  );
  clients[0].executeMemory.mockResolvedValue({
    status: 'failed',
    error: { type: 'executionLimitExceeded' },
  });
  await act(async () => run());
  expect(screen.getByRole('alert')).toHaveTextContent('execution budget');
  expect(clients[0].dispose).not.toHaveBeenCalled();
  clients[0].executeMemory.mockRejectedValue(new Error('transport'));
  await act(async () => run());
  expect(screen.getByRole('alert')).toHaveTextContent('Worker failure');
  expect(clients[0].dispose).toHaveBeenCalledTimes(1);
  await act(async () => run());
  expect(clients).toHaveLength(2);
});

test('Strict Mode disables Run while pending and disposes on unmount', async () => {
  const view = render(
    <StrictMode>
      <MemoryScreen />
    </StrictMode>,
  );
  run();
  await act(async () => {});
  const pending = deferred();
  clients[0].executeMemory.mockReturnValue(pending.promise);
  run();
  expect(screen.getByRole('button', { name: 'Run simulation' })).toBeDisabled();
  expect(screen.getByRole('status', { name: '' })).toHaveTextContent(
    'Running simulation',
  );
  fireEvent.submit(
    screen.getByRole('form', { name: 'Page replacement configuration' }),
  );
  expect(clients[0].executeMemory).toHaveBeenCalledTimes(2);
  edit('Number of page frames', '5');
  view.unmount();
  expect(clients[0].dispose).toHaveBeenCalledTimes(1);
  await act(async () => pending.reject(new Error('disposed')));
});

test('large frame configuration only renders occupied slots, and large occupied output has an explicit display cap', () => {
  const run = {
    configuration: {
      algorithm: { type: 'clock' } as const,
      frameCount: Number.MAX_SAFE_INTEGER,
      references: [0],
    },
    result: {
      ...completed.result,
      clock: { hand: 1, referenceBits: [true] },
      finalFrames: [{ frameIndex: 0, page: 0 }],
    },
  };
  const { rerender } = render(<MemoryResults run={run} />);
  expect(screen.getAllByRole('row')).toHaveLength(2);
  expect(screen.getByRole('cell')).toHaveTextContent('0');
  run.result.finalFrames = Array.from(
    { length: FRAME_RENDER_LIMIT + 1 },
    (_, frameIndex) => ({ frameIndex, page: frameIndex }),
  );
  rerender(<MemoryResults run={run} />);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(
    screen.getByRole('heading', {
      name: 'Final frames rendering limit exceeded',
    }),
  ).toBeVisible();
  expect(run.result.clock).toEqual({ hand: 1, referenceBits: [true] });
});

test('inspection shares one cursor, never executes on selection, resets on rerun and clears on configuration edits', async () => {
  const traced: MemoryRunResult = {
    ...completed,
    result: {
      ...completed.result,
      events: [1, 2, 3, 1, 4, 2, 5].map((page, referenceIndex) => ({
        referenceIndex,
        page,
        outcome: referenceIndex === 3 || referenceIndex === 5 ? 'hit' : 'fault',
        frameIndex: [0, 1, 2, 0, 0, 1, 1][referenceIndex],
        evictedPage: [null, null, null, null, 1, null, 2][referenceIndex],
      })),
    },
  };
  const original = structuredClone(traced);
  render(<MemoryScreen />);
  await act(async () => run());
  clients[0].executeMemory.mockResolvedValue(traced);
  await act(async () => run());
  const results = reveal(
    screen.getByRole('region', { name: 'Completed-run results' }),
  );
  const final = results.textContent;
  for (const name of [
    'Reference 6, page 5: Fault',
    'Reference 0, page 1: Fault',
    'Reference 3, page 1: Hit',
    'Inspect initial state',
  ]) {
    fireEvent.click(screen.getByRole('button', { name }));
  }
  expect(clients[0].executeMemory).toHaveBeenCalledTimes(2);
  expect(results.textContent).toBe(final);
  expect(traced).toEqual(original);
  fireEvent.click(
    screen.getByRole('button', { name: 'Reference 6, page 5: Fault' }),
  );
  await act(async () => run());
  expect(
    screen.getByRole('button', { name: 'Inspect initial state' }),
  ).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(
    screen.getByRole('button', { name: 'Reference 3, page 1: Hit' }),
  );
  edit('Reference string', '0');
  expect(
    screen.queryByRole('list', { name: 'Inspected frames' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Reference 3, page 1: Hit' }),
  ).not.toBeInTheDocument();
});
