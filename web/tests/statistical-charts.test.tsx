import type { ReactNode } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import {
  BarComparisonChart,
  ParameterSweepChart,
} from '../src/components/statistical-charts';
import type { ChartPoint, ChartSeries } from '../src/components/chart-data';

const calls = vi.hoisted(() => ({
  barChart: vi.fn(),
  lineChart: vi.fn(),
  bar: vi.fn(),
  line: vi.fn(),
  xAxis: vi.fn(),
  yAxis: vi.fn(),
  tooltip: vi.fn(),
}));
// Check the public Recharts configuration contract here; real rendering is exercised in Chromium.
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  CartesianGrid: () => null,
  BarChart: (props: { children: ReactNode }) => {
    calls.barChart(props);
    return <>{props.children}</>;
  },
  LineChart: (props: { children: ReactNode }) => {
    calls.lineChart(props);
    return <>{props.children}</>;
  },
  Bar: (props: unknown) => {
    calls.bar(props);
    return null;
  },
  Line: (props: unknown) => {
    calls.line(props);
    return null;
  },
  XAxis: (props: unknown) => {
    calls.xAxis(props);
    return null;
  },
  YAxis: (props: unknown) => {
    calls.yAxis(props);
    return null;
  },
  Tooltip: (props: unknown) => {
    calls.tooltip(props);
    return null;
  },
}));

beforeEach(() => {
  Object.values(calls).forEach((call) => call.mockClear());
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

type Row = {
  id: string;
  name: string;
  x: number;
  mean?: number | null;
  p95?: number | null;
};
const data: readonly Row[] = Object.freeze([
  Object.freeze({ id: 'b', name: 'Algorithm B', x: 8, mean: 8.3333, p95: 12 }),
  Object.freeze({ id: 'a', name: 'Algorithm A', x: 2, mean: null, p95: NaN }),
  Object.freeze({ id: 'c', name: 'Algorithm C', x: 5, mean: 0, p95: 0 }),
]);
const series: readonly ChartSeries<Row>[] = Object.freeze([
  Object.freeze({ id: 'mean', name: 'Mean', value: (row: Row) => row.mean }),
  Object.freeze({ id: 'p95', name: 'P95', value: (row: Row) => row.p95 }),
]);
const props = {
  title: 'CPU fixture',
  data,
  series,
  rowKey: (row: Row) => row.id,
  xAxis: { label: 'Algorithm' },
  yAxis: { label: 'Waiting', format: 'ticks' as const },
};
const openData = () =>
  fireEvent.click(screen.getByText('View data', { exact: false }));

test('bar title, visible axis descriptions, named legends and equivalent native table', () => {
  render(<BarComparisonChart {...props} category={(row) => row.name} />);
  expect(
    screen.getByRole('heading', { level: 2, name: props.title }),
  ).toBeVisible();
  expect(
    screen.getByText('Vertical axis: Waiting (simulated ticks)'),
  ).toBeVisible();
  expect(screen.getByText('Horizontal axis: Algorithm')).toBeVisible();
  const legend = screen.getByRole('list', { name: 'Series' });
  expect(
    within(legend)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual(['Mean', 'P95']);
  expect(within(legend).queryByRole('img')).not.toBeInTheDocument();
  openData();
  const table = screen.getByRole('table', { name: 'CPU fixture — data' });
  expect(
    within(table)
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent),
  ).toEqual(['Algorithm B', 'Algorithm A', 'Algorithm C']);
  expect(within(table).getByRole('cell', { name: '8.33' })).toBeVisible();
  expect(
    within(table).getAllByRole('cell', { name: 'Not available' }),
  ).toHaveLength(2);
  expect(within(table).getAllByRole('cell', { name: '0' })).toHaveLength(2);
  expect(calls.barChart.mock.calls[0][0]).toEqual(
    expect.objectContaining({ accessibilityLayer: true }),
  );
  expect(calls.yAxis.mock.calls[0][0]).toEqual(
    expect.objectContaining({ domain: [0, 'auto'], allowDataOverflow: false }),
  );
  const barProps = calls.bar.mock.calls.map(([value]) => value);
  expect(barProps.map((value) => value.name)).toEqual(['Mean', 'P95']);
  expect(new Set(barProps.map((value) => value.strokeDasharray)).size).toBe(2);
  expect(barProps.every((value) => value.isAnimationActive === false)).toBe(
    true,
  );
  expect(data.map((row) => row.id)).toEqual(['b', 'a', 'c']);
});

test('line configuration preserves numeric order, gaps, straight segments and non-clipping domains', () => {
  render(
    <ParameterSweepChart
      {...props}
      x={(row) => row.x}
      xAxis={{ label: 'Quantum', format: 'ticks' }}
      xDomain={[0, 4]}
      yDomain={[1, 6]}
    />,
  );
  const chart = calls.lineChart.mock.calls[0][0];
  expect(chart.accessibilityLayer).toBe(true);
  expect(chart.data.map((point: ChartPoint) => point.position)).toEqual([
    8, 2, 5,
  ]);
  const lines = calls.line.mock.calls.map(([value]) => value);
  for (const line of lines)
    expect(line).toEqual(
      expect.objectContaining({
        type: 'linear',
        connectNulls: false,
        isAnimationActive: false,
      }),
    );
  expect(chart.data.map(lines[0].dataKey)).toEqual([8.3333, null, 0]);
  expect(chart.data.map(lines[1].dataKey)).toEqual([12, null, 0]);
  expect(calls.xAxis.mock.calls[0][0]).toEqual(
    expect.objectContaining({
      type: 'number',
      domain: [0, 4],
      allowDataOverflow: false,
    }),
  );
  expect(calls.yAxis.mock.calls[0][0]).toEqual(
    expect.objectContaining({ domain: [1, 6], allowDataOverflow: false }),
  );
  openData();
  expect(
    screen.getAllByRole('rowheader').map((cell) => cell.textContent),
  ).toEqual(['8', '2', '5']);
});

test('axes, tooltips and tables share formatting; tooltip announces one point politely', () => {
  render(
    <BarComparisonChart
      {...props}
      category={(row) => row.name}
      yAxis={{ label: 'Waiting', format: 'ticks', locale: 'de-DE' }}
    />,
  );
  expect(calls.yAxis.mock.calls[0][0].tickFormatter(8.3333)).toBe('8,33');
  openData();
  expect(screen.getByRole('cell', { name: '8,33' })).toBeVisible();
  const point: ChartPoint = calls.barChart.mock.calls[0][0].data[0];
  const tooltip = calls.tooltip.mock.calls[0][0];
  expect(tooltip).toEqual(
    expect.objectContaining({ filterNull: false, isAnimationActive: false }),
  );
  render(tooltip.content({ active: true, payload: [{ payload: point }] }));
  const status = screen.getByRole('status');
  expect(status).toHaveAttribute('aria-live', 'polite');
  expect(status).toHaveTextContent('Algorithm B');
  expect(status).toHaveTextContent('Mean: 8,33 simulated ticks');
  expect(status).toHaveTextContent('P95: 12 simulated ticks');
});

for (const kind of ['bar', 'line']) {
  for (const empty of [
    [],
    [{ id: 'none', name: 'Unavailable', x: 1, mean: Infinity, p95: undefined }],
  ]) {
    test(`${kind}: empty or unavailable data uses EmptyState and retains the table disclosure`, () => {
      const options = { ...props, data: empty };
      render(
        kind === 'bar' ? (
          <BarComparisonChart {...options} category={(row) => row.name} />
        ) : (
          <ParameterSweepChart {...options} x={(row) => row.x} />
        ),
      );
      expect(
        screen.getByRole('heading', {
          level: 3,
          name: 'No chart data available',
        }),
      ).toBeVisible();
      expect(calls.barChart).not.toHaveBeenCalled();
      expect(calls.lineChart).not.toHaveBeenCalled();
      openData();
      expect(
        screen.getByRole('table', { name: 'CPU fixture — data' }),
      ).toBeVisible();
      if (empty.length)
        expect(
          screen.getAllByRole('cell', { name: 'Not available' }),
        ).toHaveLength(2);
      else
        expect(screen.getByText('No data points were supplied.')).toBeVisible();
    });
  }
}

test('a single zero-valued series is usable and the default line domain is left to Recharts', () => {
  render(
    <ParameterSweepChart
      {...props}
      data={[data[2]]}
      series={[series[0]]}
      x={(row) => row.x}
    />,
  );
  expect(calls.line).toHaveBeenCalledOnce();
  expect(calls.yAxis.mock.calls[0][0].domain).toBeUndefined();
  expect(calls.xAxis.mock.calls[0][0].domain).toBeUndefined();
  expect(screen.queryByText('No chart data available')).not.toBeInTheDocument();
});
