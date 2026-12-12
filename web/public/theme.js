// This blocking script runs before the page can paint and is also used by React.
((window) => {
  const storageKey = 'kernellab.theme';
  const isPreference = (value) =>
    value === 'system' || value === 'light' || value === 'dark';
  const read = () => {
    try {
      const value = window.localStorage.getItem(storageKey);
      return isPreference(value) ? value : 'system';
    } catch {
      return 'system';
    }
  };
  const save = (preference) => {
    try {
      window.localStorage.setItem(storageKey, preference);
    } catch {
      // The preference remains usable for this session when storage is blocked.
    }
  };
  const apply = (preference) => {
    const theme =
      preference === 'system'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : preference;
    window.document.documentElement.dataset.theme = theme;
    window.document.documentElement.style.colorScheme = theme;
  };
  window.kernelLabTheme = { read, save, apply };
  apply(read());
})(globalThis);
