import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { ExperimentLayout, LearnLayout } from '../src/components/layouts';

const layouts = [
  {
    Component: LearnLayout,
    regions: [
      'playback',
      'visualization',
      'explanation',
      'metrics',
      'configuration',
    ],
  },
  {
    Component: ExperimentLayout,
    regions: [
      'configuration',
      'executionControls',
      'summary',
      'comparisonResults',
    ],
  },
] as const;

for (const { Component, regions } of layouts) {
  test(`${Component.name} renders supplied regions once, in reading order, without adding landmarks or headings`, () => {
    const props = Object.fromEntries(
      regions.map((name) => [name, <button key={name}>{name}</button>]),
    );
    render(<Component {...props} />);
    expect(
      screen.getAllByRole('button').map((button) => button.textContent),
    ).toEqual([...regions]);
    for (const name of regions)
      expect(screen.getAllByRole('button', { name })).toHaveLength(1);
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  test(`${Component.name} omits absent regions and empty layout groups`, () => {
    const { container, rerender } = render(<Component />);
    expect(container).toBeEmptyDOMElement();
    for (const name of regions) {
      rerender(<Component {...{ [name]: <p>Only content</p> }} />);
      expect(screen.getByText('Only content')).toBeInTheDocument();
      // No structural element should remain as an empty placeholder.
      expect(
        [...container.querySelectorAll('div')].every(
          (element) => element.childNodes.length > 0,
        ),
      ).toBe(true);
      expect(container.querySelectorAll('p')).toHaveLength(1);
    }
    rerender(
      <Component
        {...Object.fromEntries(
          regions.map((name) => [name, [null, false, undefined, '']]),
        )}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
}

test('callers own headings and accessible names', () => {
  render(
    <LearnLayout
      configuration={
        <section aria-label="Configuration">
          <h2>Options</h2>
        </section>
      }
      visualization={
        <figure aria-label="Visualization">
          <figcaption>Content supplied by caller</figcaption>
        </figure>
      }
    />,
  );
  expect(screen.getByRole('region', { name: 'Configuration' })).toBeVisible();
  expect(
    screen.getByRole('heading', { level: 2, name: 'Options' }),
  ).toBeVisible();
  expect(screen.getByRole('figure', { name: 'Visualization' })).toBeVisible();
  expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
});
