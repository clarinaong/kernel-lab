import { expect, test } from 'vitest';
import { formatMetric } from '../src/components/metric-format';
import type { MetricFormat } from '../src/components/metric-format';

for (const [format, value, expected] of [
  ['count', 12345, '12,345'],
  ['count', 1.6, '2'],
  ['ticks', 8.3333, '8.33'],
  ['ticks', 12, '12'],
  ['percentage', 0.75, '75%'],
  ['percentage', 0.123456, '12.35%'],
  ['throughput', 0.125, '0.13'],
  ['decimal', -1234.5678, '-1,234.57'],
] as const) {
  test(`${format}: ${value} formats as ${expected}`, () => {
    expect(formatMetric(value, { format })).toBe(expected);
  });
}

const formats: MetricFormat[] = [
  'decimal',
  'count',
  'ticks',
  'percentage',
  'throughput',
];
for (const format of formats) {
  test(`${format}: zero, missing, nonfinite, and small nonzero values`, () => {
    const zero = format === 'percentage' ? '0%' : '0';
    expect(formatMetric(0, { format })).toBe(zero);
    expect(formatMetric(-0, { format })).toBe(zero);
    for (const missing of [null, undefined, NaN, Infinity, -Infinity])
      expect(formatMetric(missing, { format })).toBe('Not available');
    for (const small of [
      0.000000123,
      -0.000000123,
      Number.MIN_VALUE,
      -Number.MIN_VALUE,
    ]) {
      const formatted = formatMetric(small, { format });
      expect(formatted).not.toBe(zero);
      expect(formatted).not.toBe(`-${zero}`);
      expect(formatted).toContain('E-');
      expect(formatted).not.toMatch(/NaN|Infinity/);
    }
  });
}

test('rounding thresholds preserve values just below ordinary precision', () => {
  expect(formatMetric(0.0049)).toBe('4.9E-3');
  expect(formatMetric(0.005)).toBe('0.01');
  expect(formatMetric(0.000049, { format: 'percentage' })).toBe('4.9E-3%');
  expect(formatMetric(0.00005, { format: 'percentage' })).toBe('0.01%');
});

test('explicit locales control grouping, decimal separators, percentages and scientific notation', () => {
  expect(formatMetric(1234.567, { locale: 'de-DE' })).toBe('1.234,57');
  expect(formatMetric(0.75, { locale: 'de-DE', format: 'percentage' })).toBe(
    '75\u00a0%',
  );
  expect(formatMetric(0.0000123, { locale: 'de-DE' })).toBe('1,23E-5');
  expect(formatMetric(1234.567)).toBe('1,234.57');
});

test('formatting does not mutate caller options', () => {
  const options = Object.freeze({ format: 'ticks' as const, locale: 'en-US' });
  expect(formatMetric(1.234, options)).toBe('1.23');
  expect(options).toEqual({ format: 'ticks', locale: 'en-US' });
});
