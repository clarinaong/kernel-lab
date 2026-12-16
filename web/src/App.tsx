import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ThemePreference } from './theme';
import { Select } from './components/controls';
import { SavedExperimentsScreen } from './saved/screen';
import type { SavedRecord } from './saved/records';
import { CpuScreen } from './cpu/screen';
import { ExperimentScreen } from './experiments/screen';
import { MemoryScreen } from './memory/screen';

const pages = [
  {
    path: '/',
    title: 'KernelLab',
    label: 'Home',
    text: 'An operating systems simulation lab for CPU scheduling and page replacement.',
  },
  {
    path: '/cpu',
    title: 'CPU Scheduling',
    label: 'CPU Scheduling',
    text: 'Configure and run a CPU scheduling simulation.',
  },
  {
    path: '/memory',
    title: 'Page Replacement',
    label: 'Page Replacement',
    text: 'Configure and run a page replacement simulation.',
  },
  {
    path: '/experiments',
    title: 'Experiments',
    label: 'Experiments',
    text: 'Compare algorithms with identical workloads.',
  },
  {
    path: '/saved',
    title: 'Saved Experiments',
    label: 'Saved Experiments',
    text: 'Browse local experiment snapshots.',
  },
  {
    path: '/about',
    title: 'About KernelLab',
    label: 'About',
    text: 'KernelLab models operating systems algorithms with local simulations. It does not instrument your real operating system.',
  },
];
function currentRoute() {
  return window.location.hash.slice(1) || '/';
}
export default function App() {
  const [theme, setTheme] = useState(window.kernelLabTheme.read);
  useLayoutEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => window.kernelLabTheme.apply(theme);
    update();
    if (theme !== 'system') return;
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [theme]);
  const [route, setRoute] = useState(currentRoute);
  const [restored, setRestored] = useState<SavedRecord>();
  const heading = useRef<HTMLHeadingElement>(null);
  const previousRoute = useRef(route);
  useEffect(() => {
    const update = () => {
      const next = currentRoute();
      setRoute(next);
      if (next !== '/experiments') setRestored(undefined);
    };
    window.addEventListener('hashchange', update);
    update();
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useLayoutEffect(() => {
    if (previousRoute.current !== route) heading.current?.focus();
    previousRoute.current = route;
  }, [route]);
  const page = pages.find((page) => page.path === route);
  return (
    <div className="min-h-screen bg-page font-sans text-primary text-body">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="border-b border-border px-6 py-6 sm:px-8">
        <div className="mx-auto max-w-5xl">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <a className="text-xl font-semibold tracking-tight" href="#/">
              KernelLab
            </a>
            <div className="theme-control">
              <Select
                label="Theme"
                value={theme}
                onChange={(event) => {
                  const preference = event.target.value as ThemePreference;
                  window.kernelLabTheme.save(preference);
                  setTheme(preference);
                }}
              >
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </Select>
            </div>
          </div>
          <nav aria-label="Primary" className="mt-5">
            <ul className="flex flex-wrap gap-x-5 gap-y-3">
              {pages.map((destination) => (
                <li key={destination.path}>
                  <a
                    className="inline-block py-1 underline-offset-4 hover:underline"
                    href={`#${destination.path}`}
                    aria-current={
                      route === destination.path ? 'page' : undefined
                    }
                  >
                    {destination.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-5xl px-6 py-12 sm:px-8"
      >
        <h1 ref={heading} tabIndex={-1} className="text-heading">
          {page?.title ?? 'Page not found'}
        </h1>
        {page?.path === '/cpu' ? (
          <CpuScreen />
        ) : page?.path === '/memory' ? (
          <MemoryScreen />
        ) : page?.path === '/experiments' ? (
          <ExperimentScreen restored={restored} />
        ) : page?.path === '/saved' ? (
          <SavedExperimentsScreen
            onOpen={(record) => {
              setRestored(record);
              window.location.hash = '/experiments';
            }}
          />
        ) : (
          <p className="mt-5 max-w-prose text-body text-secondary">
            {page?.text ??
              'This destination could not be found. Return home to explore KernelLab.'}
          </p>
        )}
        {!page && (
          <a className="mt-6 inline-block underline" href="#/">
            Return home
          </a>
        )}
      </main>
    </div>
  );
}
