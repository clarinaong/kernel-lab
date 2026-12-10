import { render, screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import App from '../src/App';

test('renders the KernelLab heading inside the main landmark', () => {
  render(<App />);

  const main = screen.getByRole('main');
  const heading = within(main).getByRole('heading', {
    level: 1,
    name: 'KernelLab',
  });

  expect(heading).toBeInTheDocument();
});
