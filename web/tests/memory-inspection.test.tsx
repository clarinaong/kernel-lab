import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { MemoryInspection } from '../src/memory/inspection';
import { projectMemory, visibleRange } from '../src/memory/inspection-state';
import type { CompletedMemoryRun } from '../src/memory/store';
import type { MemoryEvent } from '../src/types/generated/inputs';

const references = [1, 2, 3, 1, 4, 2, 5];
// Explicit native known-case outcomes, not policy implementations.
const cases = [
  {
    policy: 'fifo',
    slots: [0, 1, 2, 0, 0, 1, 1],
    victims: [null, null, null, null, 1, null, 2],
    hits: [3, 5],
    final: [4, 5, 3],
  },
  {
    policy: 'lru',
    slots: [0, 1, 2, 0, 1, 2, 0],
    victims: [null, null, null, null, 2, 3, 1],
    hits: [3],
    final: [5, 4, 2],
  },
  {
    policy: 'optimal',
    slots: [0, 1, 2, 0, 0, 1, 0],
    victims: [null, null, null, null, 1, null, 4],
    hits: [3, 5],
    final: [5, 2, 3],
  },
  {
    policy: 'clock',
    slots: [0, 1, 2, 0, 0, 1, 2],
    victims: [null, null, null, null, 1, null, 3],
    hits: [3, 5],
    final: [4, 2, 5],
  },
] as const;
function fixture(
  example: (typeof cases)[number] = cases[0],
): CompletedMemoryRun {
  const events: MemoryEvent[] = references.map((page, referenceIndex) => ({
    referenceIndex,
    page,
    frameIndex: example.slots[referenceIndex],
    outcome: (example.hits as readonly number[]).includes(referenceIndex)
      ? 'hit'
      : 'fault',
    evictedPage: example.victims[referenceIndex],
  }));
  const hits = example.hits.length;
  return {
    configuration: {
      algorithm: { type: example.policy },
      frameCount: 3,
      references: [...references],
    },
    result: {
      events,
      finalFrames: example.final.map((page, frameIndex) => ({
        frameIndex,
        page,
      })),
      metrics: {
        processedReferences: 7,
        hits,
        faults: 7 - hits,
        evictions: 4 - hits,
        hitRate: hits / 7,
        faultRate: (7 - hits) / 7,
      },
    },
  };
}
function Harness({ run }: { run: CompletedMemoryRun }) {
  const [selected, select] = useState<number | null>(null);
  return <MemoryInspection run={run} selected={selected} onSelect={select} />;
}
function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
  for (const detail of document.querySelectorAll('details')) detail.open = true;
}
function frames() {
  return screen.getByRole('list', { name: 'Inspected frames' });
}
function metric(label: string) {
  return screen.getByText(label).closest('dl');
}

test.each(cases)(
  'projects recorded $policy outcomes in either direction, matching native final frames without changing trace',
  (example) => {
    const run = fixture(example);
    const events = run.result.events!;
    const original = structuredClone(run);
    expect(projectMemory(events, null)).toEqual({
      frames: new Map(),
      hits: 0,
      faults: 0,
      evictions: 0,
    });
    for (const index of [0, 6, 3, 5, 1, 6]) {
      const projected = projectMemory(events, index);
      expect(projected.hits + projected.faults).toBe(index + 1);
      if (index === 6) {
        expect(
          [...projected.frames].map(([frameIndex, page]) => ({
            frameIndex,
            page,
          })),
        ).toEqual(run.result.finalFrames);
        expect(projected).toMatchObject({
          hits: run.result.metrics.hits,
          faults: run.result.metrics.faults,
          evictions: run.result.metrics.evictions,
        });
      }
      if (index === 0) expect([...projected.frames]).toEqual([[0, 1]]);
      if (index === 3)
        expect([...projected.frames]).toEqual([
          [0, 1],
          [1, 2],
          [2, 3],
        ]);
    }
    expect(run).toEqual(original);
  },
);

test('initial, first, repeated-page hit, eviction, arbitrary backward selection and initial restoration', () => {
  const run = fixture();
  const original = structuredClone(run);
  render(<Harness run={run} />);
  expect(within(frames()).getAllByText('Empty')).toHaveLength(3);
  expect(screen.getByText(/access order, not elapsed CPU time/)).toBeVisible();
  click('Reference 0, page 1: Fault');
  expect(
    screen.getByRole('button', { name: 'Reference 0, page 1: Fault' }),
  ).toHaveAttribute('aria-pressed', 'true');
  expect(within(frames()).getByText('Page 1')).toBeVisible();
  expect(metric('Cumulative faults')).toHaveTextContent('1');
  click('Reference 3, page 1: Hit');
  expect(screen.getByText('Hit · Accessed frame 0.')).toBeVisible();
  expect(metric('Cumulative hits')).toHaveTextContent('1');
  expect(metric('Cumulative faults')).toHaveTextContent('3');
  click('Reference 4, page 4: Fault');
  expect(screen.getByText('Evicted page: 1.')).toBeVisible();
  expect(within(frames()).getByText('Page 4')).toBeVisible();
  expect(metric('Cumulative evictions')).toHaveTextContent('1');
  click('Reference 6, page 5: Fault');
  expect(
    within(frames())
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual([
    'Frame 0Page 4',
    'Frame 1Page 5Accessed frame · Fault',
    'Frame 2Page 3',
  ]);
  click('Reference 0, page 1: Fault');
  expect(within(frames()).getAllByText('Empty')).toHaveLength(2);
  click('Inspect initial state');
  expect(within(frames()).getAllByText('Empty')).toHaveLength(3);
  expect(metric('Cumulative hits')).toHaveTextContent('0');
  expect(run).toEqual(original);
});

test('page zero is occupied, can be evicted, and empty and missing traces are explicit', () => {
  const run = fixture();
  run.configuration.references = [0, 1];
  run.configuration.frameCount = 1;
  run.result.events = [
    {
      referenceIndex: 0,
      page: 0,
      frameIndex: 0,
      outcome: 'fault',
      evictedPage: null,
    },
    {
      referenceIndex: 1,
      page: 1,
      frameIndex: 0,
      outcome: 'fault',
      evictedPage: 0,
    },
  ];
  const view = render(<Harness run={run} />);
  click('Reference 0, page 0: Fault');
  expect(within(frames()).getByText('Page 0')).toBeVisible();
  click('Reference 1, page 1: Fault');
  expect(screen.getByText('Evicted page: 0.')).toBeVisible();
  view.rerender(
    <MemoryInspection
      run={{
        ...run,
        configuration: { ...run.configuration, references: [] },
        result: { ...run.result, events: [] },
      }}
      selected={null}
      onSelect={() => {}}
    />,
  );
  expect(
    screen.getByText('This workload has no references. All frames are empty.'),
  ).toBeVisible();
  expect(within(frames()).getByText('Empty')).toBeVisible();
  for (const events of [null, []]) {
    view.rerender(
      <MemoryInspection
        run={{ ...run, result: { ...run.result, events } }}
        selected={null}
        onSelect={() => {}}
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'Frame inspection unavailable' }),
    ).toBeVisible();
  }
  view.rerender(<MemoryInspection selected={null} onSelect={() => {}} />);
  expect(screen.getByText(/Run a simulation to inspect frames/)).toBeVisible();
});

function longRun(): CompletedMemoryRun {
  const run = fixture();
  run.configuration = {
    ...run.configuration,
    frameCount: 25,
    references: Array.from({ length: 25 }, (_, index) => index),
  };
  run.result.events = run.configuration.references.map(
    (page, referenceIndex) => ({
      referenceIndex,
      page,
      outcome: 'fault',
      frameIndex: referenceIndex,
      evictedPage: null,
    }),
  );
  return run;
}
test('ordinary reference strings remain visible together and selectable', () => {
  render(<Harness run={longRun()} />);
  const strip = screen.getByRole('list', { name: 'Reference strip' });
  expect(within(strip).getAllByRole('button')).toHaveLength(25);
  expect(screen.queryByLabelText('Reference page')).not.toBeInTheDocument();
  click('Reference 24, page 24: Fault');
  expect(screen.getByText('Fault · Updated frame 24.')).toBeVisible();
  click('Reference 0, page 0: Fault');
  expect(screen.getByText('Fault · Updated frame 0.')).toBeVisible();
});

test('safe-maximum frame count only generates the visible range, including the final partial page', () => {
  const run = fixture();
  run.configuration.frameCount = Number.MAX_SAFE_INTEGER;
  render(<Harness run={run} />);
  expect(within(frames()).getAllByRole('listitem')).toHaveLength(12);
  const pages = Math.ceil(Number.MAX_SAFE_INTEGER / 12);
  fireEvent.change(screen.getByLabelText('Frame page'), {
    target: { value: String(pages) },
  });
  click('Go to frame page');
  expect(within(frames()).getAllByRole('listitem')).toHaveLength(7);
  expect(
    within(frames()).getByText('Frame 9,007,199,254,740,990'),
  ).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Next frame page' }),
  ).toBeDisabled();
  expect(visibleRange(Number.MAX_SAFE_INTEGER, pages - 1, 12).end).toBe(
    Number.MAX_SAFE_INTEGER,
  );
});

test('a new run resets windows and page-entry errors without preserving a stale draft', () => {
  const view = render(
    <MemoryInspection
      run={{
        ...longRun(),
        configuration: { ...longRun().configuration, frameCount: 101 },
      }}
      selected={null}
      onSelect={() => {}}
    />,
  );

  fireEvent.change(screen.getByLabelText('Frame page'), {
    target: { value: 'bad' },
  });
  click('Go to frame page');
  expect(screen.getByLabelText('Frame page')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  view.rerender(
    <MemoryInspection
      run={{
        ...longRun(),
        configuration: { ...longRun().configuration, frameCount: 101 },
      }}
      selected={null}
      onSelect={() => {}}
    />,
  );
  expect(screen.getByLabelText('Frame page')).toHaveValue('1');
  expect(screen.getByLabelText('Frame page')).not.toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(screen.queryByLabelText('Reference page')).not.toBeInTheDocument();
});

function clockFixture(): CompletedMemoryRun {
  const run = fixture(cases[3]);
  const before = [0, 1, 2, 0, 0, 1, 1];
  const after = [1, 2, 0, 0, 1, 1, 0];
  run.result.events = run.result.events!.map((event, index) => ({
    ...event,
    clock: {
      handBefore: before[index],
      handAfter: after[index],
      clearedFrames: index === 4 ? [0, 1, 2] : index === 6 ? [1] : [],
      referenceBit: true,
    },
  }));
  run.result.clock = { hand: 0, referenceBits: [true, false, true] };
  return run;
}

test('Clock replays native hand/bit deltas, including a cleared and reset victim, backward selection and final agreement', () => {
  const run = clockFixture();
  const original = structuredClone(run);
  const events = run.result.events!;
  for (const selected of [0, 4, 3, 5, 6, 1, 6]) {
    const projected = projectMemory(events, selected, true).clock!;
    if (selected === 0)
      expect(projected).toEqual({
        hand: 1,
        referenceBits: new Map([[0, true]]),
      });
    if (selected === 3)
      expect(projected).toEqual({
        hand: 0,
        referenceBits: new Map([
          [0, true],
          [1, true],
          [2, true],
        ]),
      });
    if (selected === 4)
      expect(projected).toEqual({
        hand: 1,
        referenceBits: new Map([
          [0, true],
          [1, false],
          [2, false],
        ]),
      });
    if (selected === 5)
      expect(projected).toEqual({
        hand: 1,
        referenceBits: new Map([
          [0, true],
          [1, true],
          [2, false],
        ]),
      });
    if (selected === 6) {
      expect(projected.hand).toBe(run.result.clock!.hand);
      expect([...projected.referenceBits.values()]).toEqual(
        run.result.clock!.referenceBits,
      );
    }
  }
  render(<Harness run={run} />);
  expect(screen.getByText('Current hand: frame 0.')).toBeVisible();
  expect(within(frames()).getByText('Current hand')).toBeVisible();
  expect(
    within(frames()).queryByText(/Reference bit:/),
  ).not.toBeInTheDocument();
  click('Reference 0, page 1: Fault');
  expect(screen.getByText('Outcome: Insertion at frame 0.')).toBeVisible();
  expect(screen.getByText('Current hand: frame 1.')).toBeVisible();
  click('Reference 3, page 1: Hit');
  expect(screen.getByText('Hand before: frame 0.')).toBeVisible();
  expect(screen.getByText('Hand after: frame 0.')).toBeVisible();
  expect(screen.getByText('Outcome: Hit at frame 0.')).toBeVisible();
  click('Reference 4, page 4: Fault');
  expect(
    screen.getByRole('list', { name: 'Clock bit-clearing sequence' }),
  ).toHaveTextContent(
    'Clear reference bit at frame 0.Clear reference bit at frame 1.Clear reference bit at frame 2.',
  );
  expect(within(frames()).getAllByText('Reference bit: 1')).toHaveLength(1);
  expect(within(frames()).getAllByText('Reference bit: 0')).toHaveLength(2);
  expect(screen.getByText('Outcome: Replacement at frame 0.')).toBeVisible();
  click('Reference 6, page 5: Fault');
  expect(screen.getByText('Current hand: frame 0.')).toBeVisible();
  expect(within(frames()).getAllByText('Reference bit: 1')).toHaveLength(2);
  click('Reference 0, page 1: Fault');
  expect(within(frames()).getAllByText('Empty')).toHaveLength(2);
  click('Inspect initial state');
  expect(within(frames()).getAllByText('Empty')).toHaveLength(3);
  expect(run).toEqual(original);
});

test('one-frame replacement clears then sets the same bit and keeps hand zero', () => {
  const events: MemoryEvent[] = [0, 1].map((page, referenceIndex) => ({
    referenceIndex,
    page,
    frameIndex: 0,
    outcome: 'fault',
    evictedPage: referenceIndex === 0 ? null : 0,
    clock: {
      handBefore: 0,
      handAfter: 0,
      clearedFrames: referenceIndex === 0 ? [] : [0],
      referenceBit: true,
    },
  }));
  const projected = projectMemory(events, 1, true);
  expect(projected.frames.get(0)).toBe(1);
  expect(projected.clock).toEqual({
    hand: 0,
    referenceBits: new Map([[0, true]]),
  });
});

test('Clock empty references show hand on empty frame zero; non-Clock and missing deltas never guess Clock state', () => {
  const run = clockFixture();
  run.configuration.references = [];
  run.result.events = [];
  const view = render(<Harness run={run} />);
  expect(screen.getByText('Current hand: frame 0.')).toBeVisible();
  expect(within(frames()).getAllByText('Empty')).toHaveLength(3);
  view.rerender(<Harness run={fixture()} />);
  expect(screen.queryByText(/Current hand/)).not.toBeInTheDocument();
  expect(screen.queryByText(/second chance/)).not.toBeInTheDocument();
  view.rerender(<Harness run={fixture(cases[3])} />);
  expect(
    screen.getByRole('heading', { name: 'Frame inspection unavailable' }),
  ).toBeVisible();
});

test('hand outside a visible frame range is located arithmetically, with focus preserved during pagination', () => {
  const run = clockFixture();
  run.configuration.frameCount = Number.MAX_SAFE_INTEGER;
  run.configuration.references = [0];
  run.result.events = [
    {
      referenceIndex: 0,
      page: 0,
      frameIndex: 0,
      outcome: 'fault',
      evictedPage: null,
      clock: {
        handBefore: 0,
        handAfter: 1,
        clearedFrames: [],
        referenceBit: true,
      },
    },
  ];
  render(<Harness run={run} />);
  fireEvent.change(screen.getByLabelText('Frame page'), {
    target: { value: '750599937895083' },
  });
  click('Go to frame page');
  expect(screen.getByText('Current hand: frame 0.')).toBeVisible();
  const show = screen.getByRole('button', { name: 'Show hand' });
  // Navigation does not remount the frame pagination controls.
  const previous = screen.getByRole('button', { name: 'Previous frame page' });
  previous.focus();
  click('Previous frame page');
  expect(previous).toHaveFocus();
  fireEvent.click(show);
  expect(within(frames()).getByText('Frame 0')).toBeVisible();
  expect(within(frames()).getAllByRole('listitem')).toHaveLength(12);
  expect(within(frames()).getByText('Current hand')).toBeVisible();
});

test('long Clock scans retain recorded wraparound order with bounded pages', () => {
  const run = clockFixture();
  const cleared = [
    12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 0, 1, 2, 3, 4, 5, 6, 7,
    8, 9, 10, 11,
  ];
  // A recorded full scan beginning at hand 12; the UI must preserve this order.
  run.configuration.frameCount = 25;
  const loading: MemoryEvent[] = Array.from({ length: 25 }, (_, index) => ({
    referenceIndex: index,
    page: index,
    frameIndex: index,
    outcome: 'fault',
    evictedPage: null,
    clock: {
      handBefore: index,
      handAfter: (index + 1) % 25,
      clearedFrames: [],
      referenceBit: true,
    },
  }));
  const replacing: MemoryEvent[] = Array.from({ length: 12 }, (_, index) => ({
    referenceIndex: 25 + index,
    page: 25 + index,
    frameIndex: index,
    outcome: 'fault',
    evictedPage: index,
    clock: {
      handBefore: index,
      handAfter: index + 1,
      clearedFrames:
        index === 0 ? Array.from({ length: 25 }, (_, frame) => frame) : [],
      referenceBit: true,
    },
  }));
  const hits: MemoryEvent[] = Array.from({ length: 13 }, (_, index) => ({
    referenceIndex: 37 + index,
    page: 12 + index,
    frameIndex: 12 + index,
    outcome: 'hit',
    evictedPage: null,
    clock: {
      handBefore: 12,
      handAfter: 12,
      clearedFrames: [],
      referenceBit: true,
    },
  }));
  run.result.events = [
    ...loading,
    ...replacing,
    ...hits,
    {
      referenceIndex: 50,
      page: 37,
      frameIndex: 12,
      outcome: 'fault',
      evictedPage: 12,
      clock: {
        handBefore: 12,
        handAfter: 13,
        clearedFrames: cleared,
        referenceBit: true,
      },
    },
  ];
  run.configuration.references = run.result.events.map((event) => event.page);
  const original = structuredClone(run);
  render(<MemoryInspection run={run} selected={50} onSelect={() => {}} />);
  const sequence = () =>
    screen.getByRole('list', { name: 'Clock bit-clearing sequence' });
  expect(within(sequence()).getAllByRole('listitem')).toHaveLength(12);
  expect(within(sequence()).getAllByRole('listitem')[0]).toHaveTextContent(
    'frame 12.',
  );
  click('Next scan page');
  expect(sequence()).toHaveAttribute('start', '13');
  expect(within(sequence()).getAllByRole('listitem')[0]).toHaveTextContent(
    'frame 24.',
  );
  expect(within(sequence()).getAllByRole('listitem')[1]).toHaveTextContent(
    'frame 0.',
  );
  click('Next scan page');
  expect(within(sequence()).getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Next scan page' })).toBeDisabled();
  expect(run).toEqual(original);
});

test('very large reference traces retain bounded navigation', () => {
  const run = longRun();
  run.configuration.references = Array(101).fill(0);
  run.result.metrics.processedReferences = 101;
  run.result.events = Array.from({ length: 101 }, (_, referenceIndex) => ({
    ...run.result.events![0],
    referenceIndex,
  }));
  render(<Harness run={run} />);
  const strip = screen.getByRole('list', { name: 'Reference strip' });
  expect(within(strip).getAllByRole('button')).toHaveLength(12);
  fireEvent.change(screen.getByLabelText('Reference page'), {
    target: { value: '9' },
  });
  click('Go to reference page');
  expect(within(strip).getAllByRole('button')).toHaveLength(5);
  expect(
    screen.getByRole('button', { name: 'Next reference page' }),
  ).toBeDisabled();
});

test('reference tiles show the same reference, page and outcome as their accessible names', () => {
  render(<Harness run={fixture()} />);
  const strip = screen.getByRole('list', { name: 'Reference strip' });
  for (const tile of within(strip).getAllByRole('button')) {
    const visibleLabel = tile.textContent!.replace(/\s+/g, ' ').trim();
    const accessibleLabel = tile
      .getAttribute('aria-label')!
      .replace(/[,:]/g, '');
    expect(visibleLabel).toBe(accessibleLabel);
  }
});
