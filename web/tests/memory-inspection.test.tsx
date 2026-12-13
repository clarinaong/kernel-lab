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
test('reference and frame windows have bounded controls, boundary states, direct jumps and accessible selected state', () => {
  render(<Harness run={longRun()} />);
  const strip = () => screen.getByRole('list', { name: 'Reference strip' });
  expect(within(strip()).getAllByRole('button')).toHaveLength(12);
  expect(
    screen.getByRole('button', { name: 'Previous reference page' }),
  ).toBeDisabled();
  click('Next reference page');
  expect(
    screen.getByText('References 12–23 of 25 (zero-based indices)'),
  ).toBeVisible();
  click('Next reference page');
  expect(within(strip()).getAllByRole('button')).toHaveLength(1);
  expect(
    screen.getByRole('button', { name: 'Next reference page' }),
  ).toBeDisabled();
  click('Reference 24, page 24: Fault');
  expect(screen.getByText('Fault · Updated frame 24.')).toBeVisible();
  click('Show accessed frame');
  expect(within(frames()).getAllByRole('listitem')).toHaveLength(1);
  expect(within(frames()).getByText('Page 24')).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Next frame page' }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Reference page'), {
    target: { value: '0' },
  });
  click('Go to reference page');
  expect(screen.getByLabelText('Reference page')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  fireEvent.change(screen.getByLabelText('Reference page'), {
    target: { value: '1' },
  });
  click('Go to reference page');
  expect(within(strip()).getAllByRole('button')).toHaveLength(12);
  expect(screen.getByText('Reference 24 · Page 24')).toBeVisible();
  click('Next reference page');
  click('Next reference page');
  expect(
    screen.getByRole('button', { name: 'Reference 24, page 24: Fault' }),
  ).toHaveAttribute('aria-pressed', 'true');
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
    <MemoryInspection run={longRun()} selected={null} onSelect={() => {}} />,
  );
  click('Next reference page');
  fireEvent.change(screen.getByLabelText('Frame page'), {
    target: { value: 'bad' },
  });
  click('Go to frame page');
  expect(screen.getByLabelText('Frame page')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  view.rerender(
    <MemoryInspection run={longRun()} selected={null} onSelect={() => {}} />,
  );
  expect(screen.getByLabelText('Frame page')).toHaveValue('1');
  expect(screen.getByLabelText('Frame page')).not.toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(screen.getByLabelText('Reference page')).toHaveValue('1');
});
