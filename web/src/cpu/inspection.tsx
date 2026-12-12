import { useMemo, useState } from 'react';
import { Select } from '../components/controls';
import { ComparisonTable } from '../components/comparison-table';
import type { ComparisonColumn } from '../components/comparison-table';
import { EmptyState } from '../components/states';
import { formatMetric } from '../components/metric-format';
import type {
  CpuProcessState,
  CpuInspection,
  CpuEvent,
} from '../types/generated/inputs';
import type { CompletedRun } from './store';
import { processIdentities, TIMELINE_RENDER_LIMIT } from './timeline-data';
import { eventLabel, inspectionState } from './inspection-state';

const states = {
  notArrived: 'Not arrived',
  ready: 'Ready',
  running: 'Running',
  completed: 'Completed',
};

export function CpuInspectionPanel({ run }: { run: CompletedRun }) {
  const trace = run.result.trace;
  if (
    !trace?.inspection ||
    trace.inspection.changes.length !== trace.events.length
  )
    return (
      <EmptyState
        heading="CPU inspection unavailable"
        description="This result has no complete inspection history. Run a simulation again to collect process and queue state."
      />
    );
  if (
    trace.events.length > TIMELINE_RENDER_LIMIT ||
    trace.intervals.length > TIMELINE_RENDER_LIMIT ||
    run.configuration.processes.length > TIMELINE_RENDER_LIMIT ||
    trace.inspection.initial.readyQueues.length > TIMELINE_RENDER_LIMIT
  )
    return (
      <EmptyState
        heading="Inspection rendering limit exceeded"
        description={`Inspection supports up to ${TIMELINE_RENDER_LIMIT.toLocaleString('en-US')} events, intervals, processes, and queue levels. This completed run exceeds the display limit; its metrics remain available.`}
      />
    );
  return (
    <Inspection run={run} history={trace.inspection} events={trace.events} />
  );
}

function Inspection({
  run,
  history,
  events,
}: {
  run: CompletedRun;
  history: CpuInspection;
  events: CpuEvent[];
}) {
  const [selection, setSelection] = useState({ run, boundary: 0 });
  const boundary = selection.run === run ? selection.boundary : 0;
  const state = useMemo(
    () => inspectionState(history, boundary),
    [history, boundary],
  );
  const identities = useMemo(
    () => processIdentities(run.configuration.processes),
    [run.configuration.processes],
  );
  function process(index: number) {
    const identity = identities.get(run.configuration.processes[index].id);
    return (
      <span className="inline-flex min-w-0 items-center gap-2">
        <span
          aria-hidden="true"
          className="cpu-timeline-swatch"
          style={{ background: identity?.color }}
        />
        <span>{identity?.label}</span>
      </span>
    );
  }
  const columns: ComparisonColumn<CpuProcessState>[] = [
    {
      id: 'process',
      header: 'Process',
      render: (row) => process(row.processIndex),
    },
    { id: 'state', header: 'State', render: (row) => states[row.state] },
    {
      id: 'remaining',
      header: 'Remaining CPU (ticks)',
      numeric: true,
      format: 'count',
      value: (row) => row.remainingTime,
    },
    ...(run.configuration.algorithm.type === 'mlfq'
      ? ([
          {
            id: 'level',
            header: 'Queue level',
            numeric: true,
            format: 'count',
            value: (row) => row.queueLevel,
          },
          {
            id: 'budget',
            header: 'Remaining budget (ticks)',
            numeric: true,
            format: 'count',
            value: (row) => row.remainingBudget,
          },
        ] satisfies ComparisonColumn<CpuProcessState>[])
      : []),
  ];
  const selected = boundary > 0 ? events[boundary - 1] : undefined;
  const completed = state.processes.filter(
    (process) => process.state === 'completed',
  );
  return (
    <section aria-label="CPU state inspection" className="space-y-4">
      <h2 className="text-xl font-semibold">CPU state inspection</h2>
      <Select
        label="Inspect trace boundary"
        value={boundary}
        helpText="State immediately after the selected event. Initial state is before all arrivals."
        onChange={(event) =>
          setSelection({ run, boundary: Number(event.target.value) })
        }
      >
        <option value={0}>Initial state · 0 simulated ticks</option>
        {events.map((event, index) => (
          <option key={index} value={index + 1}>
            Event {index} · {formatMetric(event.time, { format: 'count' })}{' '}
            ticks · {eventLabel(event)}
          </option>
        ))}
      </Select>
      <p className="text-secondary">
        {selected
          ? `Event ${boundary - 1} · ${formatMetric(selected.time, { format: 'count' })} simulated ticks · ${eventLabel(selected)}`
          : 'Initial state · 0 simulated ticks'}
      </p>
      <div className="space-y-2" aria-label="CPU state">
        <h3 className="font-semibold">CPU state</h3>
        <p>
          {state.cpu.type === 'running' ? (
            <>Running process: {process(state.cpu.processIndex)}</>
          ) : state.cpu.type === 'contextSwitch' ? (
            'Context switching · no running process'
          ) : (
            'CPU idle · no running process'
          )}
        </p>
      </div>
      <div aria-label="Ready queues" className="space-y-4">
        {state.readyQueues.map((queue, level) => (
          <div key={level} className="space-y-2">
            <h3 className="font-semibold">
              {run.configuration.algorithm.type === 'mlfq'
                ? `Ready queue ${level}${level === 0 ? ' (highest priority)' : ''}`
                : 'Ready queue'}
            </h3>
            {queue.length ? (
              <ol
                aria-label={`Ready queue ${level} in dispatch order`}
                className="list-inside list-decimal space-y-2"
              >
                {queue.map((index) => (
                  <li key={index}>{process(index)}</li>
                ))}
              </ol>
            ) : (
              <p className="text-secondary">Empty</p>
            )}
          </div>
        ))}
      </div>
      <ComparisonTable
        caption="Process states (simulated ticks)"
        columns={columns}
        rows={state.processes}
        rowKey={(row) => String(row.processIndex)}
        rowHeader="process"
        emptyMessage="The workload contains no processes."
      />
      <div className="space-y-2">
        <h3 className="font-semibold">Completed processes</h3>
        {completed.length ? (
          <ul className="flex flex-wrap gap-3">
            {completed.map((row) => (
              <li key={row.processIndex}>{process(row.processIndex)}</li>
            ))}
          </ul>
        ) : (
          <p className="text-secondary">None</p>
        )}
      </div>
    </section>
  );
}
