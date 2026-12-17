import { reveal } from './reveal-details';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CpuScreen } from '../src/cpu/screen';
import { createCpuStore } from '../src/cpu/store';
import { sample } from './fixtures/cpu-run';

const worker = vi.hoisted(() => ({ execute: vi.fn(), dispose: vi.fn() }));
vi.mock('../src/validation/client', () => ({
  ValidationWorkerClient: class {
    executeCpu = worker.execute;
    dispose = worker.dispose;
  },
}));
beforeEach(() => {
  vi.useFakeTimers();
  worker.execute
    .mockReset()
    .mockResolvedValue({ status: 'completed', result: sample().result });
  worker.dispose.mockReset();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
});
afterEach(() => vi.useRealTimers());
const button = (name: string) => screen.getByRole('button', { name });
const cursor = () => screen.getByLabelText('Inspect trace boundary');
const announcement = () =>
  screen.getByRole('status', { name: 'Event navigation announcement' });
function advance(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}
async function run() {
  await act(async () => fireEvent.click(button('Run simulation')));
}
async function ready() {
  const view = render(
    <StrictMode>
      <CpuScreen />
    </StrictMode>,
  );
  await run();
  expect(cursor()).toHaveValue('0');
  expect(screen.getByLabelText('Playback speed')).toHaveValue('1');
  expect(vi.getTimerCount()).toBe(0);
  return view;
}

test('the marker advances each second even when no new engine event occurs', async () => {
  await ready();
  button('Play').focus();
  fireEvent.click(button('Play'));
  expect(button('Pause')).toHaveFocus();
  // Both recorded events at time zero are applied in their original order.
  expect(cursor()).toHaveValue('2');
  advance(999);
  expect(screen.getByText('Inspected time: 0 simulated ticks')).toBeVisible();
  advance(1);
  expect(cursor()).toHaveValue('3');
  expect(screen.getByText('Inspected time: 1 simulated ticks')).toBeVisible();
  advance(1000);
  expect(cursor()).toHaveValue('4');
  advance(1000);
  expect(cursor()).toHaveValue('4');
  expect(screen.getByText('Inspected time: 3 simulated ticks')).toBeVisible();
  expect(announcement()).toHaveTextContent(/^Playback started$/);
  fireEvent.click(button('Pause'));
  expect(button('Play')).toHaveFocus();
  advance(10000);
  expect(screen.getByText('Inspected time: 3 simulated ticks')).toBeVisible();
  fireEvent.click(button('Play'));
  advance(1000);
  expect(screen.getByText('Inspected time: 4 simulated ticks')).toBeVisible();
  expect(worker.execute).toHaveBeenCalledTimes(1);
});

test('reset preserves results and speed and returns to before the first recorded event', async () => {
  const stored = sample().result;
  const original = structuredClone(stored);
  worker.execute.mockResolvedValue({ status: 'completed', result: stored });
  await ready();
  const metrics = reveal(
    screen.getByRole('region', { name: 'Completed-run metrics' }),
  );
  const text = metrics.textContent;
  fireEvent.change(screen.getByLabelText('Playback speed'), {
    target: { value: '2' },
  });
  fireEvent.click(button('Play'));
  advance(1500);
  expect(screen.getByText('Inspected time: 3 simulated ticks')).toBeVisible();
  fireEvent.click(button('Reset'));
  expect(cursor()).toHaveValue('0');
  expect(screen.getByText('Inspected time: 0 simulated ticks')).toBeVisible();
  expect(screen.getByLabelText('Playback speed')).toHaveValue('2');
  expect(vi.getTimerCount()).toBe(0);
  expect(metrics.textContent).toBe(text);
  expect(stored).toEqual(original);
});

test('completion follows the recorded run duration, stops the timer and can be replayed', async () => {
  await ready();
  fireEvent.click(button('Play'));
  advance(8000);
  expect(cursor()).toHaveValue('5');
  expect(screen.getByText('Inspected time: 8 simulated ticks')).toBeVisible();
  expect(announcement()).toHaveTextContent(/^Playback completed$/);
  expect(button('Play')).toBeDisabled();
  expect(vi.getTimerCount()).toBe(0);
  fireEvent.change(cursor(), { target: { value: '3' } });
  expect(screen.getByText('Inspected time: 1 simulated ticks')).toBeVisible();
  expect(button('Play')).toBeEnabled();
  fireEvent.click(button('Play'));
  advance(1000);
  expect(screen.getByText('Inspected time: 2 simulated ticks')).toBeVisible();
});

test.each(['Previous event', 'Next event', 'selector'])(
  'manual %s pauses the clock and retains individual same-time event inspection',
  async (control) => {
    await ready();
    fireEvent.change(cursor(), { target: { value: '2' } });
    fireEvent.click(button('Play'));
    if (control === 'selector')
      fireEvent.change(cursor(), { target: { value: '4' } });
    else fireEvent.click(button(control));
    const boundary =
      control === 'selector' ? '4' : control === 'Previous event' ? '1' : '3';
    expect(cursor()).toHaveValue(boundary);
    expect(announcement()).toHaveTextContent('Playback paused');
    expect(vi.getTimerCount()).toBe(0);
    advance(10000);
    expect(cursor()).toHaveValue(boundary);
  },
);

test.each([
  [0.5, 2000],
  [1, 1000],
  [2, 500],
  [4, 250],
])(
  'speed %s advances one simulated tick every %s ms',
  async (speed, interval) => {
    await ready();
    const select = screen.getByLabelText('Playback speed');
    expect(select).toHaveAccessibleDescription(
      '1× advances one simulated tick per second. Next event steps through individual decisions.',
    );
    fireEvent.change(select, { target: { value: String(speed) } });
    fireEvent.click(button('Play'));
    advance(interval - 1);
    expect(screen.getByText('Inspected time: 0 simulated ticks')).toBeVisible();
    advance(1);
    expect(screen.getByText('Inspected time: 1 simulated ticks')).toBeVisible();
    advance(interval);
    expect(screen.getByText('Inspected time: 2 simulated ticks')).toBeVisible();
    fireEvent.click(button('Pause'));
    expect(vi.getTimerCount()).toBe(0);
  },
);

test('changing speed restarts a full interval and stale callbacks cannot advance time', async () => {
  const store = createCpuStore();
  await store.getState().run(worker.execute);
  const timeouts = vi.spyOn(globalThis, 'setTimeout');
  store.getState().play();
  store.getState().play();
  expect(vi.getTimerCount()).toBe(1);
  const old = timeouts.mock.calls[0][0] as () => void;
  advance(400);
  store.getState().setSpeed(2);
  old();
  expect(store.getState().playbackTime).toBe(0);
  advance(499);
  expect(store.getState().playbackTime).toBe(0);
  advance(1);
  expect(store.getState().playbackTime).toBe(1);
  expect(store.getState().announcement).toBe('Playback started');
  await store.getState().run(worker.execute);
  old();
  expect(store.getState().boundary).toBe(0);
  expect(store.getState().playbackTime).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

test('late timers advance one tick without jumping across elapsed wall-clock time', async () => {
  const store = createCpuStore();
  await store.getState().run(worker.execute);
  const timeout = vi.spyOn(globalThis, 'setTimeout');
  store.getState().play();
  const callback = timeout.mock.calls[0][0] as () => void;
  vi.setSystemTime(Date.now() + 60000);
  vi.clearAllTimers();
  callback();
  expect(store.getState().playbackTime).toBe(1);
  expect(store.getState().boundary).toBe(3);
  expect(vi.getTimerCount()).toBe(1);
  store.getState().abandon();
});

test('hidden pages pause without resuming automatically and unmount disposes playback', async () => {
  const remove = vi.spyOn(document, 'removeEventListener');
  const view = await ready();
  fireEvent.click(button('Play'));
  advance(1000);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(button('Play')).toBeEnabled();
  expect(vi.getTimerCount()).toBe(0);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  advance(10000);
  expect(screen.getByText('Inspected time: 1 simulated ticks')).toBeVisible();
  fireEvent.click(button('Play'));
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
  expect(worker.dispose).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
});

test('editing, loading another example and rerunning stop playback and never autoplay', async () => {
  await ready();
  fireEvent.change(screen.getByLabelText('Playback speed'), {
    target: { value: '4' },
  });
  fireEvent.click(button('Play'));
  advance(250);
  await run();
  expect(cursor()).toHaveValue('0');
  expect(vi.getTimerCount()).toBe(0);
  fireEvent.click(button('Play'));
  fireEvent.change(screen.getByLabelText('Context-switch overhead'), {
    target: { value: '1' },
  });
  expect(button('Play')).toBeDisabled();
  expect(vi.getTimerCount()).toBe(0);
  await run();
  expect(screen.getByLabelText('Playback speed')).toHaveValue('4');
  fireEvent.click(button('Play'));
  fireEvent.click(button('Apply to inputs'));
  advance(16);
  expect(button('Play')).toBeDisabled();
  expect(vi.getTimerCount()).toBe(0);
});

test.each(['absent', 'empty', 'missing inspection'])(
  'does not start timers for %s traces',
  async (kind) => {
    render(<CpuScreen />);
    const value = sample();
    if (kind === 'absent') value.result.trace = null;
    else if (kind === 'empty') {
      value.result.trace!.events = [];
      value.result.trace!.inspection!.changes = [];
    } else value.result.trace!.inspection = null;
    worker.execute.mockResolvedValue({
      status: 'completed',
      result: value.result,
    });
    await run();
    expect(button('Play')).toBeDisabled();
    expect(vi.getTimerCount()).toBe(0);
  },
);

test('the presentation clock never allocates an entry per simulated tick', async () => {
  const value = sample();
  value.result.finalTime = Number.MAX_SAFE_INTEGER;
  value.result.trace!.events = [
    value.result.trace!.events[0],
    { type: 'completion', processId: 'P1', time: Number.MAX_SAFE_INTEGER },
  ];
  value.result.trace!.inspection!.changes = [
    value.result.trace!.inspection!.changes[0],
    value.result.trace!.inspection!.changes[4],
  ];
  worker.execute.mockResolvedValue({
    status: 'completed',
    result: value.result,
  });
  const store = createCpuStore();
  await store.getState().run(worker.execute);
  store.getState().play();
  advance(3000);
  expect(store.getState().playbackTime).toBe(3);
  expect(store.getState().boundary).toBe(1);
  expect(vi.getTimerCount()).toBe(1);
  store.getState().abandon();
});
