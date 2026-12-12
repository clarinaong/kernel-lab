export type MetricFormat =
  'decimal' | 'count' | 'ticks' | 'percentage' | 'throughput';

export type MetricFormatOptions = {
  format?: MetricFormat;
  locale?: string;
};

export function formatMetric(
  value: number | null | undefined,
  { format = 'decimal', locale = 'en-US' }: MetricFormatOptions = {},
): string {
  if (value == null || !Number.isFinite(value)) return 'Not available';
  const maximumFractionDigits = format === 'count' ? 0 : 2;
  // Percent formatting scales fractions by 100. Preserve values that would round to zero.
  const zeroThreshold =
    (0.5 * 10 ** -maximumFractionDigits) / (format === 'percentage' ? 100 : 1);
  const small = value !== 0 && Math.abs(value) < zeroThreshold;
  return new Intl.NumberFormat(locale, {
    style: format === 'percentage' ? 'percent' : 'decimal',
    maximumFractionDigits: small ? 2 : maximumFractionDigits,
    notation: small ? 'scientific' : 'standard',
  }).format(value === 0 ? 0 : value);
}
