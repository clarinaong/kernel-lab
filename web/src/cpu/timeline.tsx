import { useId, useState } from 'react';
import { ComparisonTable } from '../components/comparison-table';
import type { ComparisonColumn } from '../components/comparison-table';
import { formatMetric } from '../components/metric-format';
import { EmptyState } from '../components/states';
import type { CpuInterval } from '../types/generated/inputs';
import type { CompletedRun } from './store';
import {
  intervalLabel,
  processIdentities,
  timelineGeometry,
  TIMELINE_RENDER_LIMIT,
} from './timeline-data';

type IntervalRow = { index: number; interval: CpuInterval };
const columns: ComparisonColumn<IntervalRow>[] = [
  {
    id: 'order',
    header: 'Interval',
    numeric: true,
    format: 'count',
    value: (row) => row.index + 1,
  },
  { id: 'type', header: 'Type', render: (row) => intervalLabel(row.interval) },
  {
    id: 'process',
    header: 'Process',
    render: (row) =>
      row.interval.type === 'execution'
        ? row.interval.processId
        : 'Not applicable',
  },
  {
    id: 'start',
    header: 'Start (ticks)',
    numeric: true,
    format: 'count',
    value: (row) => row.interval.start,
  },
  {
    id: 'end',
    header: 'End (ticks)',
    numeric: true,
    format: 'count',
    value: (row) => row.interval.end,
  },
  {
    id: 'duration',
    header: 'Duration (ticks)',
    numeric: true,
    format: 'count',
    value: (row) => row.interval.end - row.interval.start,
  },
];

function TimelineData({ intervals }: { intervals: CpuInterval[] }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>View timeline data</summary>
      {open && (
        <ComparisonTable
          caption="CPU timeline intervals (simulated ticks, [start, end))"
          columns={columns}
          rows={intervals.map((interval, index) => ({ interval, index }))}
          rowKey={(row) => String(row.index)}
          rowHeader="order"
          emptyMessage="The trace contains no intervals."
        />
      )}
    </details>
  );
}

export function CpuTimeline({
  run,
  inspectedTime,
}: {
  run?: CompletedRun;
  inspectedTime?: number;
}) {
  const id = useId();
  if (!run)
    return (
      <EmptyState
        heading="CPU timeline"
        description="Run a simulation to view execution, idle time, and context switches."
      />
    );
  if (run.result.trace === null)
    return (
      <EmptyState
        heading="CPU timeline unavailable"
        description="This result has no trace data. Run in trace mode to view its timeline."
      />
    );
  const { intervals } = run.result.trace;
  const { processes } = run.configuration;
  if (
    intervals.length > TIMELINE_RENDER_LIMIT ||
    processes.length > TIMELINE_RENDER_LIMIT
  )
    return (
      <EmptyState
        heading="Timeline rendering limit exceeded"
        description={`This view supports up to ${TIMELINE_RENDER_LIMIT.toLocaleString('en-US')} intervals and process identities. This run has ${intervals.length.toLocaleString('en-US')} intervals and ${processes.length.toLocaleString('en-US')} processes. The chart and interval table are not rendered; metrics remain available. This is a display limit, separate from engine execution limits.`}
      />
    );
  const identities = processIdentities(processes);
  const geometry = timelineGeometry(intervals, run.result.finalTime);
  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="cpu-timeline space-y-4"
    >
      <div>
        <h2 id={`${id}-heading`} className="text-xl font-semibold">
          CPU timeline
        </h2>
        <p className="mt-2 text-label text-secondary">
          Simulated ticks · intervals [start, end).
        </p>
      </div>
      {inspectedTime !== undefined && (
        <p className="text-label font-semibold">
          Inspected time: {formatMetric(inspectedTime, { format: 'count' })}{' '}
          simulated ticks
        </p>
      )}
      {intervals.length === 0 || run.result.finalTime === 0 ? (
        <p className="text-secondary">
          No CPU intervals to display. The run duration is{' '}
          {formatMetric(run.result.finalTime, { format: 'count' })} simulated
          ticks.
        </p>
      ) : (
        <>
          <div
            className="cpu-timeline-scroll"
            role="region"
            aria-label="Scrollable CPU timeline"
            tabIndex={0}
          >
            <svg
              width={geometry.width}
              height={160}
              viewBox={`0 0 ${geometry.width} 160`}
              role="img"
              aria-labelledby={`${id}-title`}
              aria-describedby={`${id}-description`}
              className="cpu-timeline-chart"
            >
              <title id={`${id}-title`}>CPU execution timeline</title>
              <desc id={`${id}-description`}>
                Single-core execution, idle time, and context-switch overhead.
                Each half-open interval is positioned proportionally to
                simulated time. Distinct intervals retain their boundaries.
                Exact values are available in View timeline data.
              </desc>
              <defs>
                <pattern
                  id={`${id}-idle`}
                  width="8"
                  height="8"
                  patternUnits="userSpaceOnUse"
                >
                  <rect width="8" height="8" fill="var(--surface)" />
                  <path
                    d="M-2 2L2 -2M0 8L8 0M6 10L10 6"
                    stroke="var(--secondary)"
                    strokeWidth="1"
                  />
                </pattern>
                <pattern
                  id={`${id}-switch`}
                  width="8"
                  height="8"
                  patternUnits="userSpaceOnUse"
                >
                  <rect width="8" height="8" fill="var(--surface)" />
                  <path
                    d="M0 0L8 8M8 0L0 8"
                    stroke="var(--secondary)"
                    strokeWidth="1"
                  />
                </pattern>
              </defs>
              {geometry.segments.map(({ interval, index, x, width }) => {
                const identity =
                  interval.type === 'execution'
                    ? identities.get(interval.processId)
                    : undefined;
                const label =
                  interval.type === 'execution'
                    ? interval.processId
                    : intervalLabel(interval);
                return (
                  <g key={index}>
                    <title>
                      {intervalLabel(interval)}
                      {interval.type === 'execution'
                        ? ` · ${interval.processId}`
                        : ''}{' '}
                      · [{interval.start}, {interval.end})
                    </title>
                    <rect
                      x={x}
                      y={28}
                      width={width}
                      height={48}
                      fill={
                        interval.type === 'execution'
                          ? (identity?.color ?? 'var(--accent)')
                          : `url(#${id}-${interval.type === 'idle' ? 'idle' : 'switch'})`
                      }
                      stroke="var(--primary)"
                      strokeWidth="1"
                      strokeDasharray={
                        interval.type === 'contextSwitch' ? '4 2' : undefined
                      }
                    />
                    {width >= label.length * 14 + 16 && (
                      <text
                        x={x + width / 2}
                        y={57}
                        textAnchor="middle"
                        fill={
                          interval.type === 'execution'
                            ? 'var(--surface)'
                            : 'var(--primary)'
                        }
                        className={
                          interval.type === 'execution'
                            ? undefined
                            : 'cpu-timeline-pattern-label'
                        }
                      >
                        {label}
                      </text>
                    )}
                  </g>
                );
              })}
              {inspectedTime !== undefined && (
                <g aria-label="Inspected time marker">
                  <title>
                    Inspected time marker at {inspectedTime} simulated ticks
                  </title>
                  <line
                    x1={geometry.position(inspectedTime)}
                    x2={geometry.position(inspectedTime)}
                    y1={12}
                    y2={90}
                    stroke="var(--surface)"
                    strokeWidth={5}
                  />
                  <line
                    x1={geometry.position(inspectedTime)}
                    x2={geometry.position(inspectedTime)}
                    y1={12}
                    y2={90}
                    stroke="var(--primary)"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                  />
                  <path
                    d={`M${geometry.position(inspectedTime) - 5} 7h10l-5 7z`}
                    fill="var(--primary)"
                  />
                </g>
              )}
              <line
                x1={24}
                x2={geometry.width - 24}
                y1={90}
                y2={90}
                stroke="var(--border)"
              />
              {geometry.ticks.map(({ time, x }, index) => (
                <g key={time}>
                  <line x1={x} x2={x} y1={90} y2={97} stroke="var(--border)" />
                  <text
                    x={x}
                    y={118}
                    textAnchor={
                      index === 0
                        ? 'start'
                        : index === geometry.ticks.length - 1
                          ? 'end'
                          : 'middle'
                    }
                    fill="var(--primary)"
                  >
                    {formatMetric(time, { format: 'count' })}
                  </text>
                </g>
              ))}
              <text
                x={geometry.width / 2}
                y={148}
                textAnchor="middle"
                fill="var(--secondary)"
              >
                Time (simulated ticks)
              </text>
            </svg>
          </div>
          <ul
            aria-label="Timeline legend"
            className="cpu-timeline-legend text-label"
          >
            {[...identities].map(([processId, identity]) => (
              <li key={processId}>
                <span
                  aria-hidden="true"
                  className="cpu-timeline-swatch"
                  style={{ background: identity.color }}
                />
                {identity.label}
              </li>
            ))}
            <li>
              <span
                aria-hidden="true"
                className="cpu-timeline-swatch cpu-timeline-idle"
              />
              Idle
            </li>
            <li>
              <span
                aria-hidden="true"
                className="cpu-timeline-swatch cpu-timeline-switch"
              />
              Context switch
            </li>
          </ul>
          <p className="text-label text-secondary">
            Scroll horizontally if needed. Very short intervals may be too small
            to see or label. View timeline data for exact values.
          </p>
        </>
      )}
      <TimelineData intervals={intervals} />
    </section>
  );
}
