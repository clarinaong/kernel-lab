export type ThemePreference = 'system' | 'light' | 'dark';

declare global {
  interface Window {
    kernelLabTheme: {
      read: () => ThemePreference;
      save: (preference: ThemePreference) => void;
      apply: (preference: ThemePreference) => void;
    };
  }
}
