import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import App from '../src/App';

afterEach(() => {
  window.history.replaceState(null, '', window.location.pathname);
});

test('renders the KernelLab heading inside the main landmark', () => {
  render(<App />);

  const main = screen.getByRole('main');
  const heading = within(main).getByRole('heading', {
    level: 1,
    name: 'KernelLab',
  });

  expect(heading).toBeInTheDocument();
});

test('destinations, active state, route focus, and unknown routes', async () => {
  render(<App />);
  const nav = screen.getByRole('navigation', { name: 'Primary' });
  for (const [path, label, title] of [
    ['/', 'Home', 'KernelLab'],
    ['/cpu', 'CPU Scheduling', 'CPU Scheduling'],
    ['/memory', 'Page Replacement', 'Page Replacement'],
    ['/experiments', 'Experiments', 'Experiments'],
    ['/saved', 'Saved Experiments', 'Saved Experiments'],
    ['/about', 'About', 'About KernelLab'],
  ]) {
    expect(within(nav).getByRole('link', { name: label })).toHaveAttribute(
      'href',
      `#${path}`,
    );
    await act(async () => {
      window.location.hash = `#${path}`;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(within(nav).getByRole('link', { name: label })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(
      screen.getByRole('heading', { level: 1, name: title }),
    ).toBeInTheDocument();
    if (path !== '/')
      expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  }
  await act(async () => {
    window.location.hash = '#/unknown';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  expect(screen.getByRole('heading', { name: 'Page not found' })).toHaveFocus();
  expect(screen.getByRole('link', { name: 'Return home' })).toHaveAttribute(
    'href',
    '#/',
  );
});
test('preserves initial focus and supports skip to content', () => {
  const button = document.createElement('button');
  document.body.append(button);
  button.focus();
  render(<App />);
  expect(button).toHaveFocus();
  fireEvent.click(screen.getByRole('link', { name: 'Skip to content' }));
  expect(screen.getByRole('main')).toHaveFocus();
  button.remove();
});

test('unfinished module pages retain one page heading and truthful ordinary empty content', async () => {
  render(<App />);
  for (const [path, title, description] of [
    [
      '/cpu',
      'CPU Scheduling',
      'CPU scheduling simulations are not yet available.',
    ],
    [
      '/memory',
      'Page Replacement',
      'Page replacement simulations are not yet available.',
    ],
    ['/experiments', 'Experiments', 'Experiments are not yet available.'],
    ['/saved', 'Saved Experiments', 'Saved experiments are not yet available.'],
  ]) {
    await act(async () => {
      window.location.hash = `#${path}`;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole('heading', { level: 1, name: title }),
    ).toHaveFocus();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Not yet available' }),
    ).toBeVisible();
    expect(screen.getByText(description)).toBeVisible();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  }
});
