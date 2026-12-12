import { render, screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { MetricDisplay, MetricGroup } from '../src/components/metrics';

function metricDefinition(label: string) {
  return within(
    screen.getByText(label, { selector: 'dt' }).parentElement!,
  ).getByRole('definition');
}

test('description lists associate visible labels with values, units and explanations', () => {
  render(
    <MetricDisplay
      label="Mean waiting time"
      value={8.3333}
      format="ticks"
      explanation="Mean time spent waiting in the ready queue."
    />,
  );
  const definition = metricDefinition('Mean waiting time');
  const label = screen.getByText('Mean waiting time', { selector: 'dt' });
  expect(label.parentElement?.tagName).toBe('DL');
  expect(definition.parentElement).toBe(label.parentElement);
  expect(label.nextElementSibling).toBe(definition);
  expect(within(definition).getByText('8.33')).toBeVisible();
  expect(within(definition).getByText('simulated ticks')).toBeVisible();
  expect(
    within(definition).getByText('Mean time spent waiting in the ready queue.'),
  ).toBeVisible();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('groups render multiple metrics in caller order with distinct label associations', () => {
  const metrics = Object.freeze([
    Object.freeze({
      label: 'Page faults',
      value: 1234,
      format: 'count' as const,
      unit: 'faults',
    }),
    Object.freeze({
      label: 'Hit rate',
      value: 0.75,
      format: 'percentage' as const,
    }),
    Object.freeze({
      label: 'Throughput',
      value: 0.125,
      format: 'throughput' as const,
    }),
  ]);
  render(
    <MetricGroup>
      {metrics.map((metric) => (
        <MetricDisplay key={metric.label} {...metric} />
      ))}
    </MetricGroup>,
  );
  expect(
    screen.getAllByRole('term').map((element) => element.textContent),
  ).toEqual(metrics.map((metric) => metric.label));
  expect(
    new Set(
      screen.getAllByRole('definition').map((element) => element.parentElement),
    ).size,
  ).toBe(3);
  for (const metric of metrics) {
    expect(
      screen.getByText(metric.label, { selector: 'dt' }).nextElementSibling,
    ).toBe(metricDefinition(metric.label));
  }
  expect(metricDefinition('Page faults')).toHaveTextContent('1,234 faults');
  expect(metricDefinition('Hit rate')).toHaveTextContent('75%');
  expect(metricDefinition('Throughput')).toHaveTextContent(
    '0.13 processes per tick',
  );
  expect(metrics.map((metric) => metric.value)).toEqual([1234, 0.75, 0.125]);
});

test('missing and nonfinite values are unavailable while zero stays zero', () => {
  const { rerender } = render(
    <MetricDisplay label="Count" value={0} format="count" />,
  );
  expect(metricDefinition('Count')).toHaveTextContent(/^0$/);
  for (const value of [null, undefined, NaN, Infinity, -Infinity]) {
    rerender(<MetricDisplay label="Count" value={value} format="count" />);
    expect(metricDefinition('Count')).toHaveTextContent(/^Not available$/);
  }
});

test('locale and explicit units are passed through; explanations are optional', () => {
  const { rerender } = render(
    <MetricDisplay
      label="Duration"
      value={1234.567}
      format="ticks"
      locale="de-DE"
      unit="simulierte Ticks"
    />,
  );
  expect(metricDefinition('Duration')).toHaveTextContent(
    '1.234,57 simulierte Ticks',
  );
  expect(screen.queryByText('simulated ticks')).not.toBeInTheDocument();
  rerender(<MetricDisplay label="Duration" value={1} />);
  expect(metricDefinition('Duration')).toHaveTextContent(/^1$/);
});
