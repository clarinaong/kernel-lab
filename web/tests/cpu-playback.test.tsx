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

test('plays at 500 ms per event, retains focus, and keeps automatic event announcements quiet', async () => {
  await ready();
  button('Play').focus();
  fireEvent.click(button('Play'));
  expect(button('Pause')).toHaveFocus();
  expect(announcement()).toHaveTextContent('Playback started');
  advance(499);
  expect(cursor()).toHaveValue('0');
  advance(1);
  expect(cursor()).toHaveValue('1');
  expect(screen.getByText('Inspected time: 0 simulated ticks')).toBeVisible();
  advance(500);
  expect(cursor()).toHaveValue('2');
  expect(screen.getByText('Inspected time: 0 simulated ticks')).toBeVisible();
  expect(announcement()).toHaveTextContent(/^Playback started$/);
  fireEvent.click(button('Pause'));
  expect(button('Play')).toHaveFocus();
  expect(announcement()).toHaveTextContent('Playback paused');
  advance(5000);
  expect(cursor()).toHaveValue('2');
  fireEvent.click(button('Play'));
  advance(500);
  expect(cursor()).toHaveValue('3');
  expect(worker.execute).toHaveBeenCalledTimes(1);
});

test('reset pauses and restores initial state while preserving results, metrics, and the stored trace', async () => {
  const result = sample().result;
  const before = structuredClone(result);
  worker.execute.mockResolvedValue({ status: 'completed', result });
  await ready();
  const metrics = screen.getByRole('region', { name: 'Completed-run metrics' });
  const metricsText = metrics.textContent;
  fireEvent.change(screen.getByLabelText('Playback speed'), {
    target: { value: '2' },
  });
  fireEvent.click(button('Play'));
  advance(750);
  expect(cursor()).toHaveValue('3');
  fireEvent.click(button('Reset'));
  expect(cursor()).toHaveValue('0');
  expect(screen.getByLabelText('Playback speed')).toHaveValue('2');
  expect(button('Play')).toBeEnabled();
  expect(announcement()).toHaveTextContent('Playback reset. Initial state');
  expect(vi.getTimerCount()).toBe(0);
  advance(5000);
  expect(cursor()).toHaveValue('0');
  expect(metrics).toHaveTextContent(metricsText!);
  expect(result).toEqual(before);
  expect(worker.execute).toHaveBeenCalledTimes(1);
});

test('completes at the final event and only enables Play after resetting or selecting an earlier event', async () => {
  await ready();
  fireEvent.change(cursor(), { target: { value: '3' } });
  fireEvent.click(button('Play'));
  advance(1000);
  expect(cursor()).toHaveValue('5');
  expect(announcement()).toHaveTextContent(/^Playback completed$/);
  expect(button('Play')).toBeDisabled();
  expect(vi.getTimerCount()).toBe(0);
  advance(5000);
  expect(cursor()).toHaveValue('5');
  fireEvent.change(cursor(), { target: { value: '4' } });
  expect(button('Play')).toBeEnabled();
  fireEvent.click(button('Play'));
  advance(500);
  expect(button('Play')).toBeDisabled();
  fireEvent.click(button('Reset'));
  expect(button('Play')).toBeEnabled();
});

test.each(['Previous event', 'Next event', 'selector'])(
  'manual %s pauses playback before navigating',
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
    expect(button('Play')).toBeEnabled();
    expect(announcement()).toHaveTextContent('Playback paused');
    if (control !== 'selector')
      expect(announcement()).toHaveTextContent(`Event ${boundary} of 5`);
    expect(vi.getTimerCount()).toBe(0);
    advance(5000);
    expect(cursor()).toHaveValue(boundary);
  },
);

test('configuration edits and new runs stop old playback and never autoplay', async () => {
  await ready();
  fireEvent.click(button('Play'));
  advance(500);
  await run();
  expect(cursor()).toHaveValue('0');
  expect(vi.getTimerCount()).toBe(0);
  advance(1000);
  expect(cursor()).toHaveValue('0');
  fireEvent.click(button('Play'));
  fireEvent.change(screen.getByLabelText('Context-switch overhead'), {
    target: { value: '1' },
  });
  expect(button('Play')).toBeDisabled();
  expect(vi.getTimerCount()).toBe(0);
  advance(1000);
  await run();
  expect(cursor()).toHaveValue('0');
  expect(vi.getTimerCount()).toBe(0);
});

test('hidden documents pause and require explicit resumption; unmount removes the timer and visibility listener', async () => {
  const remove = vi.spyOn(document, 'removeEventListener');
  const view = await ready();
  fireEvent.change(screen.getByLabelText('Playback speed'), {
    target: { value: '4' },
  });
  fireEvent.click(button('Play'));
  advance(125);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(button('Play')).toBeEnabled();
  expect(announcement()).toHaveTextContent('Playback paused');
  expect(vi.getTimerCount()).toBe(0);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  advance(1000);
  expect(cursor()).toHaveValue('1');
  fireEvent.click(button('Play'));
  advance(125);
  expect(cursor()).toHaveValue('2');
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
  expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  expect(worker.dispose).toHaveBeenCalledTimes(1);
  advance(5000);
});

test.each(['absent', 'empty', 'missing inspection'])(
  'does not start timers for %s traces',
  async (kind) => {
    render(<CpuScreen />);
    expect(button('Play')).toBeDisabled();
    expect(button('Reset')).toBeDisabled();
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
    fireEvent.click(button('Play'));
    expect(button('Play')).toBeDisabled();
    expect(button('Reset')).toBeDisabled();
    expect(vi.getTimerCount()).toBe(0);
  },
);

test('repeated Play uses one timer, delayed callbacks advance one event, and old callbacks cannot move a later run', async () => {
  const store = createCpuStore();
  await store.getState().run(worker.execute);
  const timeout = vi.spyOn(globalThis, 'setTimeout');
  store.getState().play();
  store.getState().play();
  expect(vi.getTimerCount()).toBe(1);
  const callback = timeout.mock.calls[0][0];
  if (typeof callback !== 'function')
    throw new Error('Expected a playback callback');
  // Move the wall clock without executing timers, then deliver the late callback.
  vi.setSystemTime(Date.now() + 60_000);
  vi.clearAllTimers();
  callback();
  expect(store.getState().boundary).toBe(1);
  expect(vi.getTimerCount()).toBe(1);
  await store.getState().run(worker.execute);
  store.getState().play();
  callback();
  expect(store.getState().boundary).toBe(0);
  expect(vi.getTimerCount()).toBe(1);
  advance(500);
  expect(store.getState().boundary).toBe(1);
  store.getState().abandon();
  expect(vi.getTimerCount()).toBe(0);
});

test.each([
  [0.5, 1000],
  [1, 500],
  [2, 250],
  [4, 125],
])('speed %s advances one event every %s ms', async (speed, interval) => {
  await ready();
  const select = screen.getByRole('combobox', { name: 'Playback speed' });
  expect(select).toHaveAccessibleDescription(
    'Changes event playback speed, not simulated CPU time.',
  );
  expect(
    Array.from(
      select.querySelectorAll('option'),
      (option) => option.textContent,
    ),
  ).toEqual(['0.5× speed', '1× speed', '2× speed', '4× speed']);
  fireEvent.change(select, { target: { value: String(speed) } });
  expect(vi.getTimerCount()).toBe(0);
  fireEvent.click(button('Play'));
  advance(interval - 1);
  expect(cursor()).toHaveValue('0');
  advance(1);
  expect(cursor()).toHaveValue('1');
  advance(interval);
  expect(cursor()).toHaveValue('2');
  expect(screen.getByText('Inspected time: 0 simulated ticks')).toBeVisible();
  fireEvent.click(button('Pause'));
  expect(vi.getTimerCount()).toBe(0);
  advance(interval * 2);
  expect(cursor()).toHaveValue('2');
});

test('changing speed during playback restarts a full interval, preserves position, and does not announce changes', async () => {
  await ready();
  const speed = screen.getByLabelText('Playback speed');
  fireEvent.click(button('Play'));
  advance(400);
  fireEvent.change(speed, { target: { value: '2' } });
  expect(cursor()).toHaveValue('0');
  expect(button('Pause')).toBeEnabled();
  expect(vi.getTimerCount()).toBe(1);
  advance(100); // The canceled 1× timer would have fired here.
  expect(cursor()).toHaveValue('0');
  advance(149);
  expect(cursor()).toHaveValue('0');
  advance(1);
  expect(cursor()).toHaveValue('1');
  fireEvent.change(speed, { target: { value: '4' } });
  advance(60);
  fireEvent.change(speed, { target: { value: '0.5' } });
  advance(65); // The canceled 4× timer must not advance the cursor.
  expect(cursor()).toHaveValue('1');
  fireEvent.change(speed, { target: { value: '2' } });
  fireEvent.change(speed, { target: { value: '4' } });
  fireEvent.change(speed, { target: { value: '1' } });
  expect(vi.getTimerCount()).toBe(1);
  advance(499);
  expect(cursor()).toHaveValue('1');
  advance(1);
  expect(cursor()).toHaveValue('2');
  expect(announcement()).toHaveTextContent(/^Playback started$/);
  expect(worker.execute).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Pause'));
  fireEvent.change(speed, { target: { value: '0.5' } });
  expect(vi.getTimerCount()).toBe(0);
  advance(5000);
  expect(cursor()).toHaveValue('2');
});

test('speed remains selected across reset, configuration edits, and runs, but not page visits', async () => {
  const view = await ready();
  const speed = screen.getByLabelText('Playback speed');
  fireEvent.change(speed, { target: { value: '4' } });
  expect(vi.getTimerCount()).toBe(0);
  advance(2000);
  expect(cursor()).toHaveValue('0');
  fireEvent.click(button('Play'));
  advance(125);
  fireEvent.click(button('Reset'));
  expect(speed).toHaveValue('4');
  expect(vi.getTimerCount()).toBe(0);
  await run();
  expect(speed).toHaveValue('4');
  expect(vi.getTimerCount()).toBe(0);
  fireEvent.click(button('Play'));
  advance(125);
  expect(cursor()).toHaveValue('1');
  fireEvent.change(screen.getByLabelText('Context-switch overhead'), {
    target: { value: '1' },
  });
  expect(vi.getTimerCount()).toBe(0);
  await run();
  expect(speed).toHaveValue('4');
  view.unmount();
  render(<CpuScreen />);
  expect(screen.getByLabelText('Playback speed')).toHaveValue('1');
});

test('completion after a speed change stops the timer, and stale callbacks from earlier speeds are ignored', async () => {
  const store = createCpuStore();
  await store.getState().run(worker.execute);
  const before = structuredClone(store.getState().completed);
  const timeout = vi.spyOn(globalThis, 'setTimeout');
  store.getState().play();
  const callback = timeout.mock.calls[0][0];
  if (typeof callback !== 'function')
    throw new Error('Expected playback callback');
  advance(300);
  store.getState().setSpeed(4);
  callback();
  expect(store.getState().boundary).toBe(0);
  expect(vi.getTimerCount()).toBe(1);
  advance(125 * 5);
  expect(store.getState().boundary).toBe(5);
  expect(store.getState().playing).toBe(false);
  expect(store.getState().announcement).toBe('Playback completed');
  expect(vi.getTimerCount()).toBe(0);
  store.getState().setSpeed(0.5);
  expect(vi.getTimerCount()).toBe(0);
  expect(store.getState().completed).toEqual(before);
  expect(worker.execute).toHaveBeenCalledTimes(1);
});

test('explanations follow selection, steps, playback and reset without executing again, and clear on edits', async () => {
  await ready();
  const explanation = () =>
    screen.getByRole('region', { name: 'Scheduling explanations' });
  expect(explanation()).toHaveTextContent(
    'No trace events have been applied yet',
  );
  fireEvent.click(button('Next event'));
  expect(explanation()).toHaveTextContent(
    'P1 arrives and joins the ready queue',
  );
  fireEvent.click(button('Next event'));
  expect(explanation()).toHaveTextContent(
    'P1 starts CPU execution for the first time',
  );
  fireEvent.click(button('Previous event'));
  expect(explanation()).toHaveTextContent(
    'P1 arrives and joins the ready queue',
  );
  fireEvent.change(cursor(), { target: { value: '3' } });
  expect(explanation()).toHaveTextContent(
    'P2 arrives and joins the ready queue',
  );
  fireEvent.click(button('Play'));
  advance(500);
  expect(explanation()).toHaveTextContent(
    'P3 arrives and joins the ready queue',
  );
  expect(announcement()).toHaveTextContent('Playback started');
  expect(explanation()).not.toHaveAttribute('aria-live');
  fireEvent.click(button('Reset'));
  expect(explanation()).toHaveTextContent(
    'No trace events have been applied yet',
  );
  expect(worker.execute).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText('Scheduling algorithm'), {
    target: { value: 'roundRobin' },
  });
  expect(
    screen.queryByRole('region', { name: 'Scheduling explanations' }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Time quantum'), {
    target: { value: '7' },
  });
  await run();
  expect(explanation()).toHaveTextContent('quantum of 7 ticks');
  fireEvent.change(screen.getByLabelText('Time quantum'), {
    target: { value: '3' },
  });
  expect(
    screen.queryByRole('region', { name: 'Scheduling explanations' }),
  ).not.toBeInTheDocument();
});
