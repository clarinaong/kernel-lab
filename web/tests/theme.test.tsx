import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import App from '../src/App';

function system(dark: boolean) {
  const media = {
    matches: dark,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  vi.mocked(window.matchMedia).mockReturnValue(
    media as unknown as MediaQueryList,
  );
  return media;
}

for (const dark of [false, true]) {
  for (const saved of [null, 'light', 'dark', 'system', 'invalid']) {
    test(`system dark=${dark}, saved=${saved}`, () => {
      system(dark);
      if (saved !== null) localStorage.setItem('kernellab.theme', saved);
      render(<App />);
      const preference = ['light', 'dark', 'system'].includes(saved ?? '')
        ? saved
        : 'system';
      expect(screen.getByRole('combobox', { name: 'Theme' })).toHaveValue(
        preference,
      );
      expect(document.documentElement.style.colorScheme).toBe(
        preference === 'system' ? (dark ? 'dark' : 'light') : preference,
      );
    });
  }
}

test('selection persists, system updates only System, and listeners are cleaned up', () => {
  const media = system(false);
  const { unmount } = render(<App />);
  const select = screen.getByRole('combobox', { name: 'Theme' });
  const listener = media.addEventListener.mock.calls[0][1] as () => void;
  media.matches = true;
  act(listener);
  expect(document.documentElement.style.colorScheme).toBe('dark');
  fireEvent.change(select, { target: { value: 'light' } });
  expect(localStorage.getItem('kernellab.theme')).toBe('light');
  expect(document.documentElement.style.colorScheme).toBe('light');
  expect(media.removeEventListener).toHaveBeenCalledWith('change', listener);
  expect(media.addEventListener).toHaveBeenCalledTimes(1);
  fireEvent.change(select, { target: { value: 'dark' } });
  expect(localStorage.getItem('kernellab.theme')).toBe('dark');
  fireEvent.change(select, { target: { value: 'system' } });
  expect(localStorage.getItem('kernellab.theme')).toBe('system');
  const latest = media.addEventListener.mock.calls[1][1];
  unmount();
  expect(media.removeEventListener).toHaveBeenLastCalledWith('change', latest);
});

test('blocked storage reads default to System; failed writes keep session selection', () => {
  system(true);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  render(<App />);
  const select = screen.getByRole('combobox', { name: 'Theme' });
  expect(select).toHaveValue('system');
  expect(document.documentElement.style.colorScheme).toBe('dark');
  fireEvent.change(select, { target: { value: 'light' } });
  expect(select).toHaveValue('light');
  expect(document.documentElement.style.colorScheme).toBe('light');
});
