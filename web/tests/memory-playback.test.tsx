import { reveal } from './reveal-details';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MemoryScreen } from '../src/memory/screen';
import { createMemoryStore } from '../src/memory/store';
import type { MemoryExecutionResult } from '../src/types/generated/inputs';

const worker = vi.hoisted(() => ({ execute: vi.fn(), dispose: vi.fn() }));
vi.mock('../src/validation/client', () => ({
  ValidationWorkerClient: class {
    executeMemory = worker.execute;
    dispose = worker.dispose;
  },
}));
function result(length = 7, frameCount = 3): MemoryExecutionResult {
  return {
    events: Array.from({ length }, (_, referenceIndex) => ({
      referenceIndex,
      page: referenceIndex,
      frameIndex: referenceIndex % frameCount,
      outcome: 'fault',
      evictedPage:
        referenceIndex < frameCount ? null : referenceIndex - frameCount,
      clock: {
        handBefore: referenceIndex % frameCount,
        handAfter: (referenceIndex + 1) % frameCount,
        referenceBit: true,
        clearedFrames:
          referenceIndex === frameCount
            ? Array.from({ length: frameCount }, (_, i) => i)
            : [],
      },
    })),
    finalFrames: Array.from(
      { length: Math.min(length, frameCount) },
      (_, frameIndex) => ({
        frameIndex,
        page:
          frameIndex +
          Math.floor((length - 1 - frameIndex) / frameCount) * frameCount,
      }),
    ),
    metrics: {
      processedReferences: length,
      hits: 0,
      faults: length,
      evictions: Math.max(0, length - frameCount),
      hitRate: 0,
      faultRate: length ? 1 : 0,
    },
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  worker.execute
    .mockReset()
    .mockResolvedValue({ status: 'completed', result: result() });
  worker.dispose.mockReset();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
});
afterEach(() => vi.useRealTimers());
const button = (name: string) => screen.getByRole('button', { name });
const announcement = () =>
  screen.getByRole('status', { name: 'Reference navigation announcement' });
const position = () => screen.getByLabelText('Inspected reference');
function advance(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}
async function run() {
  await act(async () => fireEvent.click(button('Run simulation')));
}
async function ready() {
  const view = render(
    <StrictMode>
      <MemoryScreen />
    </StrictMode>,
  );
  await run();
  expect(position()).toHaveTextContent('Before reference 0');
  expect(vi.getTimerCount()).toBe(0);
  return view;
}
test('steps complete references in both directions with native boundary states', async () => {
  await ready();
  expect(button('Previous reference')).toBeDisabled();
  fireEvent.click(button('Next reference'));
  expect(position()).toHaveTextContent('Reference 0 · Page 0');
  expect(announcement()).toHaveTextContent('Reference 0 of 6');
  fireEvent.click(button('Previous reference'));
  expect(position()).toHaveTextContent('Before reference 0');
  fireEvent.click(button('Reference 6, page 6: Fault'));
  expect(button('Next reference')).toBeDisabled();
  expect(button('Play')).toBeDisabled();
  fireEvent.click(button('Previous reference'));
  expect(button('Play')).toBeEnabled();
});
test('play, pause, resume, completion and reset preserve trace, final metrics, speed and focus', async () => {
  const stored = result();
  const original = structuredClone(stored);
  worker.execute.mockResolvedValue({ status: 'completed', result: stored });
  await ready();
  const metrics = reveal(
    screen.getByRole('region', { name: 'Completed-run results' }),
  );
  const text = metrics.textContent;
  button('Play').focus();
  fireEvent.click(button('Play'));
  expect(button('Pause')).toHaveFocus();
  fireEvent.click(button('Pause'));
  advance(15000);
  expect(position()).toHaveTextContent('Before reference 0');
  expect(button('Play')).toHaveFocus();
  fireEvent.click(button('Play'));
  advance(3000);
  expect(position()).toHaveTextContent('Reference 1 · Page 1');
  expect(announcement()).toHaveTextContent(/^Playback started$/);
  advance(7500);
  expect(button('Play')).toBeDisabled();
  expect(announcement()).toHaveTextContent(/^Playback completed$/);
  // jsdom schedules a rendering tick to fix focus after a button is disabled.
  advance(48);
  expect(vi.getTimerCount()).toBe(0);
  fireEvent.change(screen.getByLabelText('Playback speed'), {
    target: { value: '2' },
  });
  fireEvent.click(button('Reset'));
  expect(position()).toHaveTextContent('Before reference 0');
  expect(screen.getByLabelText('Playback speed')).toHaveValue('2');
  expect(metrics.textContent).toBe(text);
  expect(stored).toEqual(original);
  expect(worker.execute).toHaveBeenCalledTimes(1);
});
test.each([
  [0.5, 3000],
  [1, 1500],
  [2, 750],
  [4, 375],
])(
  'speed %s waits %s ms and changes restart the full interval',
  async (speed, interval) => {
    await ready();
    if (speed === 1)
      fireEvent.change(screen.getByLabelText('Playback speed'), {
        target: { value: '2' },
      });
    fireEvent.click(button('Play'));
    advance(300);
    fireEvent.change(screen.getByLabelText('Playback speed'), {
      target: { value: String(speed) },
    });
    const remaining = interval;
    advance(remaining - 1);
    expect(position()).toHaveTextContent('Before reference 0');
    advance(3);
    expect(position()).toHaveTextContent('Reference 0 · Page 0');
    advance(interval);
    expect(position()).toHaveTextContent('Reference 1 · Page 1');
    expect(vi.getTimerCount()).toBe(1);
  },
);
test.each([
  'Previous reference',
  'Next reference',
  'Reference 4, page 4: Fault',
  'Inspect initial state',
])('manual %s pauses', async (name) => {
  await ready();
  fireEvent.click(button('Reference 2, page 2: Fault'));
  fireEvent.click(button('Play'));
  fireEvent.click(button(name));
  const text = position().textContent;
  expect(announcement()).toHaveTextContent('Playback paused');
  expect(vi.getTimerCount()).toBe(0);
  advance(30000);
  expect(position().textContent).toBe(text);
});
test('edits, new runs, hidden documents and unmount stop playback under Strict Mode', async () => {
  const remove = vi.spyOn(document, 'removeEventListener');
  const view = await ready();
  fireEvent.change(screen.getByLabelText('Playback speed'), {
    target: { value: '4' },
  });
  fireEvent.click(button('Play'));
  await run();
  expect(vi.getTimerCount()).toBe(0);
  expect(screen.getByLabelText('Playback speed')).toHaveValue('4');
  fireEvent.click(button('Play'));
  fireEvent.change(screen.getByLabelText('Number of page frames'), {
    target: { value: '4' },
  });
  expect(button('Play')).toBeDisabled();
  expect(vi.getTimerCount()).toBe(0);
  await run();
  fireEvent.click(button('Play'));
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(announcement()).toHaveTextContent('Playback paused');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  advance(15000);
  expect(position()).toHaveTextContent('Before reference 0');
  fireEvent.click(button('Play'));
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
  expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
});
test('empty and incomplete traces cannot start timers', async () => {
  const store = createMemoryStore();
  store.getState().edit((d) => ({ ...d, references: '' }));
  await store
    .getState()
    .run(async () => ({ status: 'completed', result: result(0) }));
  store.getState().play();
  expect(vi.getTimerCount()).toBe(0);
  store.getState().edit((d) => ({ ...d, references: '1 2' }));
  await store
    .getState()
    .run(async () => ({ status: 'completed', result: result(1) }));
  store.getState().play();
  expect(vi.getTimerCount()).toBe(0);
});
test('old request completion cannot replace a new run after abandonment', async () => {
  const store = createMemoryStore();
  let resolve!: (value: {
    status: 'completed';
    result: MemoryExecutionResult;
  }) => void;
  const pending = store.getState().run(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  store.getState().abandon();
  const fresh = result();
  await store
    .getState()
    .run(async () => ({ status: 'completed', result: fresh }));
  resolve({ status: 'completed', result: result(1) });
  await pending;
  expect(store.getState().completed?.result).toBe(fresh);
  expect(store.getState().selectedReference).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});
async function configureWorkload(length: number, frameCount = length) {
  worker.execute.mockResolvedValue({
    status: 'completed',
    result: result(length, frameCount),
  });
  render(<MemoryScreen />);
  fireEvent.change(screen.getByLabelText('Reference string'), {
    target: { value: Array.from({ length }, (_, i) => i).join(' ') },
  });
  fireEvent.change(screen.getByLabelText('Number of page frames'), {
    target: { value: String(frameCount) },
  });
  await run();
}

test.each([14, 100])(
  'compact layout displays all %s frames and references without pagination',
  async (length) => {
    await configureWorkload(length);
    expect(
      within(
        screen.getByRole('list', { name: 'Reference strip' }),
      ).getAllByRole('button'),
    ).toHaveLength(length);
    expect(
      within(
        screen.getByRole('list', { name: 'Inspected frames' }),
      ).getAllByRole('listitem'),
    ).toHaveLength(length);
    expect(
      button(`Reference ${length - 1}, page ${length - 1}: Fault`),
    ).toBeVisible();
    expect(
      screen.getByText(`Frame ${length - 1}`, { exact: true }),
    ).toBeVisible();
    for (const subject of ['frame', 'reference']) {
      expect(
        screen.queryByRole('button', { name: `Next ${subject} page` }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: `Previous ${subject} page` }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByLabelText(
          `${subject === 'frame' ? 'Frame' : 'Reference'} page`,
          { exact: true },
        ),
      ).not.toBeInTheDocument();
    }
  },
);

test('reference window follows playback without focus movement, frame pagination stays explicit', async () => {
  await configureWorkload(101);
  expect(
    within(screen.getByRole('list', { name: 'Reference strip' })).getAllByRole(
      'button',
    ),
  ).toHaveLength(12);
  expect(
    within(screen.getByRole('list', { name: 'Inspected frames' })).getAllByRole(
      'listitem',
    ),
  ).toHaveLength(12);
  fireEvent.click(button('Next frame page'));
  fireEvent.click(button('Next frame page'));
  button('Play').focus();
  fireEvent.click(button('Play'));
  advance(18000);
  expect(button('Reference 11, page 11: Fault')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(screen.getByLabelText('Reference page', { exact: true })).toHaveValue(
    '1',
  );
  advance(1500);
  expect(button('Pause')).toHaveFocus();
  expect(button('Reference 12, page 12: Fault')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(
    screen.queryByRole('button', { name: 'Reference 11, page 11: Fault' }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText('Reference page', { exact: true })).toHaveValue(
    '2',
  );
  expect(screen.getByLabelText('Frame page', { exact: true })).toHaveValue('3');
  expect(screen.getByText('Frame 24', { exact: true })).toBeVisible();
  expect(button('Show accessed frame')).toBeVisible();
  fireEvent.click(button('Reset'));
  expect(button('Reference 0, page 0: Fault')).toBeVisible();
  expect(screen.getByLabelText('Reference page', { exact: true })).toHaveValue(
    '1',
  );
  expect(screen.getByLabelText('Frame page', { exact: true })).toHaveValue('3');
});
test('Clock scanning, bits and hand apply and reverse as one complete reference', async () => {
  await ready();
  fireEvent.change(screen.getByLabelText('Replacement algorithm'), {
    target: { value: 'clock' },
  });
  await run();
  fireEvent.click(button('Reference 2, page 2: Fault'));
  fireEvent.click(button('Play'));
  advance(1500);
  expect(screen.getByText('Current hand: frame 1.')).toBeVisible();
  expect(screen.getAllByText('Reference bit: 0')).toHaveLength(2);
  expect(screen.getAllByText('Reference bit: 1')).toHaveLength(1);
  fireEvent.click(button('Previous reference'));
  expect(screen.getByText('Current hand: frame 0.')).toBeVisible();
  expect(screen.getAllByText('Reference bit: 1')).toHaveLength(3);
});

test('reset during playback cancels the next reference without clearing results', async () => {
  await ready();
  fireEvent.click(button('Play'));
  advance(1500);
  fireEvent.click(button('Reset'));
  advance(15000);
  expect(position()).toHaveTextContent('Before reference 0');
  expect(vi.getTimerCount()).toBe(0);
  expect(worker.execute).toHaveBeenCalledTimes(1);
});

test('empty workload disables navigation and playback', async () => {
  worker.execute.mockResolvedValue({ status: 'completed', result: result(0) });
  render(<MemoryScreen />);
  fireEvent.change(screen.getByLabelText('Reference string'), {
    target: { value: '' },
  });
  await run();
  for (const name of ['Previous reference', 'Next reference', 'Play', 'Reset'])
    expect(button(name)).toBeDisabled();
  expect(vi.getTimerCount()).toBe(0);
});

test('delayed callbacks advance just once and cancelled callbacks cannot touch a newer run', async () => {
  const store = createMemoryStore();
  await store
    .getState()
    .run(async () => ({ status: 'completed', result: result() }));
  const timeout = vi.spyOn(globalThis, 'setTimeout');
  store.getState().play();
  const callback = timeout.mock.calls.at(-1)![0] as () => void;
  vi.setSystemTime(Date.now() + 10000);
  // Model delivery after a stalled event loop without delivering other timers.
  callback();
  expect(store.getState().selectedReference).toBe(0);
  store.getState().pause();
  await store
    .getState()
    .run(async () => ({ status: 'completed', result: result() }));
  store.getState().play();
  callback();
  expect(store.getState().selectedReference).toBeNull();
  store.getState().abandon();
  // The manually delivered timeout is still owned by the fake clock.
  vi.runAllTimers();
  expect(store.getState().selectedReference).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});
