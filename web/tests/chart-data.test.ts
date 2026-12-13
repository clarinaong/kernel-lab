import { expect, test } from 'vitest';
import {
  axisDescription,
  axisValue,
  chartPoints,
  lineValue,
} from '../src/components/chart-data';
import type { ChartSeries } from '../src/components/chart-data';

type Row = {
  id: string;
  x?: number | null;
  y?: number | null;
  other?: number | null;
};
const series: readonly ChartSeries<Row>[] = Object.freeze([
  Object.freeze({ id: 'mean', name: 'Mean', value: (row: Row) => row.y }),
  Object.freeze({ id: 'other', name: 'Other', value: (row: Row) => row.other }),
]);

test('normalization preserves order and zeros, replaces unavailable values, and never mutates supplied data', () => {
  const rows = Object.freeze([
    Object.freeze({ id: 'b', x: 8, y: 12, other: Infinity }),
    Object.freeze({ id: 'a', x: 2, y: null, other: NaN }),
    Object.freeze({ id: 'c', x: 5, y: 0, other: -Infinity }),
    Object.freeze({ id: 'd', x: Infinity, y: 9 }),
    Object.freeze({ id: 'e', x: 3, y: 1e-9 }),
  ]);
  const points = chartPoints<Row>(
    rows,
    series,
    (row) => row.id,
    (row) => row.x,
  );
  expect(points.map((point) => point.key)).toEqual(['b', 'a', 'c', 'd', 'e']);
  expect(points.map((point) => point.position)).toEqual([8, 2, 5, null, 3]);
  expect(points.map((point) => point.values)).toEqual([
    [12, null],
    [null, null],
    [0, null],
    [9, null],
    [1e-9, null],
  ]);
  expect(points.map((point) => lineValue(point, 0))).toEqual([
    12,
    null,
    0,
    null,
    1e-9,
  ]);
  expect(rows[0]).toEqual({ id: 'b', x: 8, y: 12, other: Infinity });
  expect(rows.map((row) => row.id)).toEqual(['b', 'a', 'c', 'd', 'e']);
  expect(series.map((item) => item.id)).toEqual(['mean', 'other']);
});

test('categories stay in caller order, including repeated category names', () => {
  const points = chartPoints(
    [
      { id: 'b', y: 4 },
      { id: 'a', y: 0 },
    ],
    series,
    (row) => row.id,
    () => 'Same category',
  );
  expect(points.map((point) => point.key)).toEqual(['b', 'a']);
  expect(points.map((point) => point.position)).toEqual([
    'Same category',
    'Same category',
  ]);
});

test('axis and accessible values reuse metric formatting with explicit units and locale', () => {
  expect(axisDescription({ label: 'Waiting', format: 'ticks' })).toBe(
    'Waiting (simulated ticks)',
  );
  expect(axisDescription({ label: 'Throughput', format: 'throughput' })).toBe(
    'Throughput (processes per tick)',
  );
  expect(
    axisValue(1234.567, { label: 'Waiting', format: 'ticks', locale: 'de-DE' }),
  ).toBe('1.234,57 simulated ticks');
  expect(
    axisValue(0.75, { label: 'Rate', format: 'percentage', unit: '%' }),
  ).toBe('75%');
  expect(axisValue(1e-9, { label: 'Throughput', format: 'throughput' })).toBe(
    '1E-9 processes per tick',
  );
  expect(axisValue(undefined, { label: 'Count', format: 'count' })).toBe(
    'Not available',
  );
});

test('series and row identifiers are validated rather than silently colliding', () => {
  const rows = [{ id: 'a', y: 0 }];
  const prepare = (items: readonly ChartSeries<Row>[]) =>
    chartPoints(
      rows,
      items,
      (row) => row.id,
      (row) => row.id,
    );
  expect(() => prepare([series[0], series[0]])).toThrow('unique identifiers');
  expect(() => prepare([{ ...series[0], name: ' ' }])).toThrow(
    'readable names',
  );
  expect(() =>
    prepare(
      Array.from({ length: 6 }, (_, index) => ({
        ...series[0],
        id: String(index),
      })),
    ),
  ).toThrow('at most five');
  expect(() =>
    chartPoints(
      [...rows, ...rows],
      series,
      (row) => row.id,
      (row) => row.id,
    ),
  ).toThrow('unique row keys');
});
