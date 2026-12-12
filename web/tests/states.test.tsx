import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { EmptyState, ErrorState, LoadingState } from '../src/components/states';

test('loading provides its full visible label as a polite, atomic status', () => {
  render(<LoadingState label="Loading saved experiments…" />);
  const status = screen.getByRole('status');
  expect(status).toHaveTextContent('Loading saved experiments…');
  expect(status).toBeVisible();
  expect(status).toHaveAttribute('aria-live', 'polite');
  expect(status).toHaveAttribute('aria-atomic', 'true');
  // Text alone conveys loading; there are no decorative images or indicators.
  expect(
    within(status).queryByRole('img', { hidden: true }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
});

test('empty state has ordinary content and optionally renders a caller action', () => {
  const { rerender } = render(
    <EmptyState heading="No matches" description="Try a different search." />,
  );
  expect(
    screen.getByRole('heading', { level: 2, name: 'No matches' }),
  ).toBeVisible();
  expect(screen.getByText('Try a different search.')).toBeVisible();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  rerender(
    <EmptyState
      heading="No matches"
      description="Try a different search."
      action={<a href="#/">Return home</a>}
    />,
  );
  expect(screen.getByRole('link', { name: 'Return home' })).toHaveAttribute(
    'href',
    '#/',
  );
});

test('error state is ordinary content unless alert announcements are requested', () => {
  const props = {
    heading: 'Could not load results',
    message: 'Check your connection and try again.',
  };
  const { rerender } = render(<ErrorState {...props} />);
  expect(
    screen.getByRole('heading', { level: 2, name: props.heading }),
  ).toBeVisible();
  expect(screen.getByText(props.message)).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  rerender(<ErrorState {...props} announce />);
  expect(screen.getByRole('alert')).toHaveTextContent(props.heading);
  expect(screen.getByRole('alert')).toHaveTextContent(props.message);
  rerender(
    <ErrorState {...props} announce={false} retryLabel="Retry loading" />,
  );
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('retry uses the shared button and invokes the callback only on activation', () => {
  const retry = vi.fn();
  const props = {
    heading: 'Could not load results',
    message: 'Please try again.',
    onRetry: retry,
  };
  const { rerender } = render(<ErrorState {...props} />);
  expect(retry).not.toHaveBeenCalled();
  const button = screen.getByRole('button', { name: 'Try again' });
  expect(button).toHaveAttribute('type', 'button');
  fireEvent.click(button);
  expect(retry).toHaveBeenCalledOnce();
  rerender(<ErrorState {...props} retryLabel="Reload results" />);
  fireEvent.click(screen.getByRole('button', { name: 'Reload results' }));
  expect(retry).toHaveBeenCalledTimes(2);
});

for (const level of [1, 2, 3, 4, 5, 6] as const) {
  test(`empty and error states allow heading level ${level}`, () => {
    render(
      <>
        <EmptyState
          heading="Nothing to display"
          headingLevel={level}
          description="Choose another view."
        />
        <ErrorState
          heading="Results unavailable"
          headingLevel={level}
          message="Try again later."
        />
      </>,
    );
    expect(
      screen.getByRole('heading', { level, name: 'Nothing to display' }),
    ).toBeVisible();
    expect(
      screen.getByRole('heading', { level, name: 'Results unavailable' }),
    ).toBeVisible();
  });
}

test('mounting and updating states never moves focus', () => {
  const { rerender } = render(<button>Keep focus</button>);
  const button = screen.getByRole('button', { name: 'Keep focus' });
  button.focus();
  for (const announce of [false, true]) {
    rerender(
      <>
        <button>Keep focus</button>
        <LoadingState label="Loading results…" />
        <EmptyState heading="No matches" description="Choose another view." />
        <ErrorState
          heading="Results unavailable"
          message="Try again later."
          announce={announce}
          onRetry={vi.fn()}
        />
      </>,
    );
    expect(button).toHaveFocus();
  }
});
