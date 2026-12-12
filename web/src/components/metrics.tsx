import type { ReactNode } from 'react';
import { formatMetric } from './metric-format';
import type { MetricFormatOptions } from './metric-format';

type MetricDisplayProps = MetricFormatOptions & {
  label: string;
  value: number | null | undefined;
  unit?: string;
  explanation?: string;
};

export function MetricDisplay({
  label,
  value,
  format = 'decimal',
  locale = 'en-US',
  unit = format === 'ticks'
    ? 'simulated ticks'
    : format === 'throughput'
      ? 'processes per tick'
      : undefined,
  explanation,
}: MetricDisplayProps) {
  return (
    <dl className="metric-display space-y-2">
      <dt className="text-label text-secondary">{label}</dt>
      <dd>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="numeric-data text-body font-semibold">
            {formatMetric(value, { format, locale })}
          </span>
          {unit && <span className="text-label text-secondary"> {unit}</span>}
        </div>
        {explanation && (
          <p className="mt-2 text-label text-secondary">{explanation}</p>
        )}
      </dd>
    </dl>
  );
}

export function MetricGroup({ children }: { children: ReactNode }) {
  return <div className="metric-group">{children}</div>;
}
