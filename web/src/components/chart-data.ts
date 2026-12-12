import type { MetricFormatOptions } from './metric-format';
import { formatMetric } from './metric-format';

export type ChartAxis = MetricFormatOptions & { label: string; unit?: string };

/** Up to four series, each with a unique identifier and a readable name. */
export type ChartSeries<Row> = {
  id: string;
  name: string;
  value: (row: Row) => number | null | undefined;
};

export type ChartPoint = {
  key: string;
  position: string | number | null;
  values: (number | null)[];
};

function finite(value: number | null | undefined) {
  return value != null && Number.isFinite(value) ? value : null;
}

export function chartPoints<Row>(
  data: readonly Row[],
  series: readonly ChartSeries<Row>[],
  rowKey: (row: Row) => string,
  position: (row: Row) => string | number | null | undefined,
): ChartPoint[] {
  if (
    series.length > 4 ||
    new Set(series.map((item) => item.id)).size !== series.length ||
    series.some((item) => !item.id.trim() || !item.name.trim())
  ) {
    throw new Error(
      'Charts require at most four series with unique identifiers and readable names.',
    );
  }
  const points = data.map((row) => {
    const x = position(row);
    return {
      key: rowKey(row),
      position: typeof x === 'string' ? x : finite(x),
      values: series.map((item) => finite(item.value(row))),
    };
  });
  if (new Set(points.map((point) => point.key)).size !== points.length)
    throw new Error('Charts require unique row keys.');
  return points;
}

export function axisUnit(axis: ChartAxis) {
  return (
    axis.unit ??
    (axis.format === 'ticks'
      ? 'simulated ticks'
      : axis.format === 'throughput'
        ? 'processes per tick'
        : undefined)
  );
}

export function axisDescription(axis: ChartAxis) {
  const unit = axisUnit(axis);
  return unit ? `${axis.label} (${unit})` : axis.label;
}

export function axisValue(value: number | null | undefined, axis: ChartAxis) {
  const unit = axisUnit(axis);
  return `${formatMetric(value, axis)}${unit && !(axis.format === 'percentage' && unit === '%') ? ` ${unit}` : ''}`;
}

export function lineValue(point: ChartPoint, seriesIndex: number) {
  return typeof point.position === 'number' ? point.values[seriesIndex] : null;
}
