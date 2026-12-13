import { useId } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { TooltipContentProps } from 'recharts';
import { ComparisonTable } from './comparison-table';
import type { ComparisonColumn } from './comparison-table';
import { EmptyState } from './states';
import { formatMetric } from './metric-format';
import {
  axisDescription,
  axisValue,
  chartPoints,
  lineValue,
} from './chart-data';
import type { ChartAxis, ChartPoint, ChartSeries } from './chart-data';

const strokes = ['', '8 4', '2 4', '10 3 2 3', '12 4 2 4 2 4'];
const colors = [
  'var(--accent)',
  'var(--chart-series-2)',
  'var(--chart-series-3)',
  'var(--chart-series-4)',
  'var(--chart-series-5)',
];

type ChartProps<Row> = {
  title: string;
  data: readonly Row[];
  series: readonly ChartSeries<Row>[];
  rowKey: (row: Row) => string;
  xAxis: ChartAxis;
  yAxis: ChartAxis;
};

type Domain = readonly [number, number];

export function BarComparisonChart<Row>({
  category,
  data,
  series,
  rowKey,
  ...props
}: ChartProps<Row> & { category: (row: Row) => string }) {
  return (
    <StatisticalChart
      {...props}
      kind="bar"
      points={chartPoints(data, series, rowKey, category)}
      series={series}
    />
  );
}

export function ParameterSweepChart<Row>({
  x,
  data,
  series,
  rowKey,
  ...props
}: ChartProps<Row> & {
  x: (row: Row) => number | null | undefined;
  /** Domains expand when necessary to include valid supplied values. */
  xDomain?: Domain;
  yDomain?: Domain;
  xTicks?: readonly number[];
}) {
  return (
    <StatisticalChart
      {...props}
      kind="line"
      points={chartPoints(data, series, rowKey, x)}
      series={series}
    />
  );
}

function StatisticalChart({
  title,
  kind,
  points,
  series,
  xAxis,
  yAxis,
  xDomain,
  yDomain,
  xTicks,
}: {
  title: string;
  kind: 'bar' | 'line';
  points: ChartPoint[];
  series: readonly { id: string; name: string }[];
  xAxis: ChartAxis;
  yAxis: ChartAxis;
  xDomain?: Domain;
  yDomain?: Domain;
  xTicks?: readonly number[];
}) {
  const id = useId();
  const hasValues = points.some(
    (point) =>
      (kind === 'bar' || typeof point.position === 'number') &&
      point.values.some((value) => value !== null),
  );
  const columns: ComparisonColumn<ChartPoint>[] = [
    kind === 'bar'
      ? {
          id: 'position',
          header: axisDescription(xAxis),
          render: (point) => point.position,
        }
      : {
          id: 'position',
          header: axisDescription(xAxis),
          numeric: true,
          ...xAxis,
          value: (point) =>
            typeof point.position === 'number' ? point.position : null,
        },
    ...series.map((item, index): ComparisonColumn<ChartPoint> => ({
      id: `series-${item.id}`,
      header: `${item.name} — ${axisDescription(yAxis)}`,
      numeric: true,
      ...yAxis,
      value: (point) => point.values[index],
    })),
  ];
  const formatX = (value: unknown) =>
    formatMetric(typeof value === 'number' ? value : undefined, xAxis);
  const formatY = (value: unknown) =>
    formatMetric(typeof value === 'number' ? value : undefined, yAxis);
  const tooltip = ({ active, payload }: TooltipContentProps) => {
    const point = payload[0]?.payload as ChartPoint | undefined;
    if (!active || !point) return null;
    return (
      <div
        className="chart-tooltip"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <p>
          {typeof point.position === 'string'
            ? point.position
            : axisValue(point.position, xAxis)}
        </p>
        <ul>
          {series.map((item, index) => (
            <li key={item.id}>
              {item.name}: {axisValue(point.values[index], yAxis)}
            </li>
          ))}
        </ul>
      </div>
    );
  };
  const axes = (
    <>
      <CartesianGrid
        stroke="var(--border)"
        strokeDasharray="3 3"
        vertical={false}
      />
      <XAxis
        ticks={xTicks ? [...xTicks] : undefined}
        dataKey="position"
        type={kind === 'line' ? 'number' : 'category'}
        domain={xDomain ? [...xDomain] : undefined}
        allowDataOverflow={false}
        tickFormatter={kind === 'line' ? formatX : undefined}
        tick={{ fill: 'var(--secondary)', fontSize: 12 }}
        stroke="var(--border)"
        minTickGap={12}
      />
      <YAxis
        type="number"
        domain={
          kind === 'bar' ? [0, 'auto'] : yDomain ? [...yDomain] : undefined
        }
        allowDataOverflow={false}
        tickFormatter={formatY}
        tick={{ fill: 'var(--secondary)', fontSize: 12 }}
        stroke="var(--border)"
        width={64}
      />
      <Tooltip
        content={tooltip}
        filterNull={false}
        isAnimationActive={false}
        cursor={false}
        wrapperStyle={{ maxWidth: 'min(18rem, 100%)', pointerEvents: 'none' }}
      />
    </>
  );
  return (
    <figure className="stat-chart">
      <figcaption>
        <h2 id={`${id}-title`} className="text-body font-semibold">
          {title}
        </h2>
      </figcaption>
      <p id={`${id}-y`} className="text-label text-secondary">
        Vertical axis: {axisDescription(yAxis)}
      </p>
      <ul className="chart-legend" aria-label="Series">
        {series.map((item, index) => (
          <li key={item.id}>
            <svg
              width="32"
              height="18"
              viewBox="0 0 32 18"
              aria-hidden="true"
              focusable="false"
            >
              {kind === 'bar' ? (
                <rect
                  x="3"
                  y="3"
                  width="26"
                  height="12"
                  fill={colors[index]}
                  fillOpacity={0.2}
                  stroke={colors[index]}
                  strokeWidth="2"
                  strokeDasharray={strokes[index]}
                />
              ) : (
                <line
                  x1="1"
                  y1="9"
                  x2="31"
                  y2="9"
                  stroke={colors[index]}
                  strokeWidth="2"
                  strokeDasharray={strokes[index]}
                />
              )}
            </svg>
            <span>{item.name}</span>
          </li>
        ))}
      </ul>
      {hasValues ? (
        <div className="chart-plot">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            {kind === 'bar' ? (
              <BarChart
                data={points}
                accessibilityLayer
                aria-label={`${title} chart`}
                aria-describedby={`${id}-x ${id}-y`}
                margin={{ top: 12, right: 16, bottom: 12, left: 0 }}
              >
                {axes}
                {series.map((item, index) => (
                  <Bar
                    key={item.id}
                    name={item.name}
                    dataKey={(point: ChartPoint) => point.values[index]}
                    fill={colors[index]}
                    fillOpacity={0.2}
                    stroke={colors[index]}
                    strokeWidth={2}
                    strokeDasharray={strokes[index]}
                    isAnimationActive={false}
                  />
                ))}
              </BarChart>
            ) : (
              <LineChart
                data={points}
                accessibilityLayer
                aria-label={`${title} chart`}
                aria-describedby={`${id}-x ${id}-y`}
                margin={{ top: 12, right: 16, bottom: 12, left: 0 }}
              >
                {axes}
                {series.map((item, index) => (
                  <Line
                    key={item.id}
                    name={item.name}
                    dataKey={(point: ChartPoint) => lineValue(point, index)}
                    type="linear"
                    connectNulls={false}
                    stroke={colors[index]}
                    strokeDasharray={strokes[index]}
                    strokeWidth={2}
                    dot={{ r: 3, fill: colors[index] }}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            )}
          </ResponsiveContainer>
        </div>
      ) : (
        <EmptyState
          heading="No chart data available"
          description="No finite values are available to plot."
          headingLevel={3}
        />
      )}
      <p id={`${id}-x`} className="text-label text-secondary">
        Horizontal axis: {axisDescription(xAxis)}
      </p>
      <details>
        <summary>
          View data<span className="sr-only"> for {title}</span>
        </summary>
        <ComparisonTable
          caption={`${title} — data`}
          columns={columns}
          rows={points}
          rowKey={(point) => point.key}
          rowHeader="position"
          emptyMessage="No data points were supplied."
        />
      </details>
    </figure>
  );
}
