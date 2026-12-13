import { useMemo, useState } from 'react';
import { Button, Input } from '../components/controls';
import { EmptyState } from '../components/states';
import { MetricDisplay, MetricGroup } from '../components/metrics';
import { formatMetric } from '../components/metric-format';
import type { CompletedMemoryRun } from './store';
import type { MemoryEvent } from '../types/generated/inputs';
import {
  hasReferenceTrace,
  FRAME_PAGE_SIZE,
  projectMemory,
  REFERENCE_PAGE_SIZE,
  visibleRange,
} from './inspection-state';

const count = (value: number) => formatMetric(value, { format: 'count' });

function PageWindow({
  subject,
  run,
  total,
  page,
  size,
  onPage,
}: {
  subject: 'reference' | 'frame' | 'scan';
  run: CompletedMemoryRun;
  total: number;
  page: number;
  size: number;
  onPage: (page: number) => void;
}) {
  const range = visibleRange(total, page, size);
  const [draft, setDraft] = useState({
    run,
    page,
    text: String(page + 1),
    error: '',
  });
  const current = draft.run === run && draft.page === page;
  const text = current ? draft.text : String(page + 1);
  function navigate(page: number) {
    setDraft({ run, page, text: String(page + 1), error: '' });
    onPage(page);
  }
  const singular = { reference: 'Reference', frame: 'Frame', scan: 'Scan' }[
    subject
  ];
  const label = {
    reference: 'References',
    frame: 'Frames',
    scan: 'Scan steps',
  }[subject];
  return (
    <div className="space-y-3">
      <p className="text-label text-secondary">
        {total === 0
          ? `No ${subject}s in this trace.`
          : subject === 'scan'
            ? `${label} ${count(range.start + 1)}–${count(range.end)} of ${count(total)}`
            : `${label} ${count(range.start)}–${count(range.end - 1)} of ${count(total)} (zero-based indices)`}
      </p>
      {range.pages > 1 && (
        <form
          aria-label={`${label} pagination`}
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const requested = /^[0-9]+$/.test(text) ? Number(text) : NaN;
            if (
              !Number.isSafeInteger(requested) ||
              requested < 1 ||
              requested > range.pages
            ) {
              setDraft({
                run,
                page,
                text,
                error: `Enter a page from 1 to ${count(range.pages)}.`,
              });
              return;
            }
            navigate(requested - 1);
          }}
        >
          <div className="flex flex-wrap gap-3">
            <Button
              appearance="secondary"
              aria-label={`Previous ${subject} page`}
              disabled={page === 0}
              onClick={() => navigate(page - 1)}
            >
              Previous page
            </Button>
            <Button
              appearance="secondary"
              aria-label={`Next ${subject} page`}
              disabled={page === range.pages - 1}
              onClick={() => navigate(page + 1)}
            >
              Next page
            </Button>
          </div>
          <div className="memory-page-jump">
            <Input
              label={`${singular} page`}
              inputMode="numeric"
              value={text}
              helpText={`Page ${count(page + 1)} of ${count(range.pages)}.`}
              error={current ? draft.error : undefined}
              onChange={(event) =>
                setDraft({ run, page, text: event.target.value, error: '' })
              }
            />
            <Button
              type="submit"
              appearance="secondary"
              aria-label={`Go to ${subject} page`}
            >
              Go
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function MemoryInspection({
  run,
  selected,
  onSelect,
}: {
  run?: CompletedMemoryRun;
  selected: number | null;
  onSelect: (index: number | null) => void;
}) {
  if (!run)
    return (
      <EmptyState
        heading="Frame inspection"
        description="Run a simulation to inspect frames and reference outcomes."
      />
    );
  const events = run.result.events;
  if (!hasReferenceTrace(run))
    return (
      <EmptyState
        heading="Frame inspection unavailable"
        description="This result has no complete reference trace. Run in trace mode to inspect frames."
      />
    );
  return (
    <Inspection
      run={run}
      events={events!}
      selected={selected}
      onSelect={onSelect}
    />
  );
}

function Inspection({
  run,
  events,
  selected,
  onSelect,
}: {
  run: CompletedMemoryRun;
  events: MemoryEvent[];
  selected: number | null;
  onSelect: (index: number | null) => void;
}) {
  const isClock = run.configuration.algorithm.type === 'clock';
  const [navigation, setNavigation] = useState({
    run,
    references: 0,
    selected,
    frames: 0,
  });
  let pages =
    navigation.run === run
      ? navigation
      : { run, references: 0, frames: 0, selected };
  if (pages.selected !== selected) {
    const references =
      selected === null ? 0 : Math.floor(selected / REFERENCE_PAGE_SIZE);
    pages = { ...pages, references, selected };
    setNavigation(pages);
  }
  const projection = useMemo(
    () => projectMemory(events, selected, isClock),
    [events, selected, isClock],
  );
  const referenceRange = visibleRange(
    events.length,
    pages.references,
    REFERENCE_PAGE_SIZE,
  );
  const frameRange = visibleRange(
    run.configuration.frameCount,
    pages.frames,
    FRAME_PAGE_SIZE,
  );
  const event = selected === null ? undefined : events[selected];
  const hand = projection.clock?.hand;
  const accessedVisible =
    event &&
    event.frameIndex >= frameRange.start &&
    event.frameIndex < frameRange.end;
  return (
    <section aria-label="Frame inspection" className="space-y-6">
      <div className="space-y-2">
        <h2 className="text-xl font-semibold">Frame inspection</h2>
        <p className="text-label text-secondary">
          Reference indices show access order, not elapsed CPU time. Select a
          reference to inspect the state immediately after it.
        </p>
      </div>
      {isClock && (
        <p className="text-label text-secondary">
          Clock gives referenced pages a second chance by clearing their
          reference bits during a scan.
        </p>
      )}
      <Button
        appearance="secondary"
        aria-label="Inspect initial state"
        aria-pressed={selected === null}
        onClick={() => onSelect(null)}
      >
        Initial state
      </Button>
      <div className="space-y-3">
        <h3 className="font-semibold">Reference strip</h3>
        <PageWindow
          subject="reference"
          run={run}
          total={events.length}
          page={pages.references}
          size={REFERENCE_PAGE_SIZE}
          onPage={(references) => setNavigation({ ...pages, references })}
        />
        {events.length === 0 ? (
          <p>This workload has no references. All frames are empty.</p>
        ) : (
          <ol aria-label="Reference strip" className="memory-reference-strip">
            {events
              .slice(referenceRange.start, referenceRange.end)
              .map((reference) => (
                <li key={reference.referenceIndex}>
                  <Button
                    appearance={
                      selected === reference.referenceIndex
                        ? 'primary'
                        : 'secondary'
                    }
                    className={`memory-reference memory-reference-${reference.outcome}`}
                    aria-label={`Reference ${reference.referenceIndex}, page ${reference.page}: ${reference.outcome === 'hit' ? 'Hit' : 'Fault'}`}
                    aria-pressed={selected === reference.referenceIndex}
                    onClick={() => onSelect(reference.referenceIndex)}
                  >
                    <span className="block numeric-data">
                      #{count(reference.referenceIndex)} · Page{' '}
                      {count(reference.page)}
                    </span>
                    <span className="block text-label">
                      {reference.outcome === 'hit' ? 'Hit' : 'Fault'}
                    </span>
                  </Button>
                </li>
              ))}
          </ol>
        )}
      </div>
      <div aria-label="Inspected reference" className="space-y-2">
        <h3 className="font-semibold">
          {event
            ? `Reference ${count(event.referenceIndex)} · Page ${count(event.page)}`
            : 'Before reference 0'}
        </h3>
        {event ? (
          <>
            <p>
              {event.outcome === 'hit' ? 'Hit' : 'Fault'} ·{' '}
              {event.outcome === 'hit' ? 'Accessed' : 'Updated'} frame{' '}
              {count(event.frameIndex)}.
            </p>
            <p>
              {event.evictedPage === null
                ? 'No page was evicted.'
                : `Evicted page: ${count(event.evictedPage)}.`}
            </p>
            {!accessedVisible && (
              <Button
                appearance="secondary"
                onClick={() =>
                  setNavigation({
                    ...pages,
                    frames: Math.floor(event.frameIndex / FRAME_PAGE_SIZE),
                  })
                }
              >
                Show accessed frame
              </Button>
            )}
          </>
        ) : (
          <p>Initial state: no references have been processed.</p>
        )}
      </div>
      {event?.clock && isClock && (
        <ClockScan key={event.referenceIndex} run={run} event={event} />
      )}
      <div className="space-y-3">
        <h3 className="font-semibold">Counts at inspected position</h3>
        <MetricGroup>
          <MetricDisplay
            label="Cumulative hits"
            value={projection.hits}
            format="count"
          />
          <MetricDisplay
            label="Cumulative faults"
            value={projection.faults}
            format="count"
          />
          <MetricDisplay
            label="Cumulative evictions"
            value={projection.evictions}
            format="count"
          />
        </MetricGroup>
      </div>
      <div className="space-y-3">
        <h3 className="font-semibold">Inspected frames</h3>
        {hand !== undefined && (
          <div className="space-y-2">
            <p>Current hand: frame {count(hand)}.</p>
            {(hand < frameRange.start || hand >= frameRange.end) && (
              <Button
                appearance="secondary"
                onClick={() =>
                  setNavigation({
                    ...pages,
                    frames: Math.floor(hand / FRAME_PAGE_SIZE),
                  })
                }
              >
                Show hand
              </Button>
            )}
          </div>
        )}
        <PageWindow
          subject="frame"
          run={run}
          total={run.configuration.frameCount}
          page={pages.frames}
          size={FRAME_PAGE_SIZE}
          onPage={(frames) => setNavigation({ ...pages, frames })}
        />
        <ol aria-label="Inspected frames" className="memory-frames">
          {Array.from(
            { length: frameRange.end - frameRange.start },
            (_, offset) => {
              const index = frameRange.start + offset;
              const page = projection.frames.get(index);
              const accessed = event?.frameIndex === index;
              return (
                <li
                  key={index}
                  className={`memory-frame${accessed ? ` memory-frame-accessed memory-reference-${event.outcome}` : ''}`}
                >
                  <p className="text-label text-secondary">
                    Frame {count(index)}
                  </p>
                  <p className="font-semibold">
                    {page === undefined ? 'Empty' : `Page ${count(page)}`}
                  </p>
                  {projection.clock && page !== undefined && (
                    <p className="text-label">
                      Reference bit:{' '}
                      {projection.clock.referenceBits.get(index) ? '1' : '0'}
                    </p>
                  )}
                  {projection.clock?.hand === index && (
                    <p className="text-label font-semibold">Current hand</p>
                  )}
                  {accessed && (
                    <p className="text-label">
                      Accessed frame ·{' '}
                      {event.outcome === 'hit' ? 'Hit' : 'Fault'}
                    </p>
                  )}
                </li>
              );
            },
          )}
        </ol>
      </div>
    </section>
  );
}

function ClockScan({
  run,
  event,
}: {
  run: CompletedMemoryRun;
  event: MemoryEvent;
}) {
  const [navigation, setNavigation] = useState({ run, event, page: 0 });
  const page =
    navigation.run === run && navigation.event === event ? navigation.page : 0;
  const delta = event.clock;
  if (!delta) return null;
  const range = visibleRange(delta.clearedFrames.length, page, FRAME_PAGE_SIZE);
  return (
    <section aria-label="Clock reference details" className="space-y-3">
      <h3 className="font-semibold">Clock reference details</h3>
      <p>Hand before: frame {count(delta.handBefore)}.</p>
      <h4 className="font-semibold">Bit clears in scan order</h4>
      {delta.clearedFrames.length === 0 ? (
        <p>No reference bits were cleared.</p>
      ) : (
        <>
          <PageWindow
            subject="scan"
            run={run}
            total={delta.clearedFrames.length}
            page={page}
            size={FRAME_PAGE_SIZE}
            onPage={(page) => setNavigation({ run, event, page })}
          />
          <ol
            aria-label="Clock bit-clearing sequence"
            start={range.start + 1}
            className="list-decimal pl-6 space-y-2"
          >
            {delta.clearedFrames
              .slice(range.start, range.end)
              .map((frame, offset) => (
                <li key={range.start + offset}>
                  Clear reference bit at frame {count(frame)}.
                </li>
              ))}
          </ol>
          <p className="text-label text-secondary">
            These steps show bits cleared during this reference. The accessed
            frame’s final bit is shown in the inspected frames.
          </p>
        </>
      )}
      <p>
        Outcome:{' '}
        {event.outcome === 'hit'
          ? 'Hit'
          : event.evictedPage === null
            ? 'Insertion'
            : 'Replacement'}{' '}
        at frame {count(event.frameIndex)}.
      </p>
      <p>Hand after: frame {count(delta.handAfter)}.</p>
    </section>
  );
}
