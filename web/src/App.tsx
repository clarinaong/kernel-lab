import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ThemePreference } from './theme';
import { Select } from './components/controls';
import { Icon } from './components/icon';
import { SavedExperimentsScreen } from './saved/screen';
import type { SavedRecord } from './saved/records';
import { CpuScreen } from './cpu/screen';
import { ExperimentScreen } from './experiments/screen';
import { MemoryScreen } from './memory/screen';
import { Overview } from './overview';
import { DocumentationScreen } from './documentation';

const pages = [
  {
    path: '/',
    title: 'Operating systems lab',
    label: 'Overview',
    icon: 'grid',
    group: 'System',
    text: 'Step through CPU scheduling and memory management one decision at a time.',
  },
  {
    path: '/cpu',
    title: 'CPU Scheduling',
    label: 'CPU Scheduling',
    icon: 'cpu',
    group: 'System',
    text: 'Edit process arrivals and bursts, then run the scheduler and inspect each recorded decision.',
  },
  {
    path: '/memory',
    title: 'Page Replacement',
    label: 'Page Replacement',
    icon: 'layers',
    group: 'System',
    text: 'Set the frame count and step through the reference string to see which pages are loaded or evicted.',
  },
  {
    path: '/experiments',
    title: 'Experiments',
    label: 'Experiments',
    icon: 'flask',
    group: 'Analysis',
    text: 'Compare algorithms on the same workload, or vary a parameter to see how the results change.',
  },
  {
    path: '/saved',
    title: 'Saved Experiments',
    label: 'Saved Experiments',
    icon: 'bookmark',
    group: 'Analysis',
    text: 'Open a saved snapshot to inspect its inputs, rerun a comparison, or export its results.',
  },
  {
    path: '/docs',
    title: 'Documentation',
    label: 'Documentation',
    icon: 'book',
    group: 'Reference',
    text: 'Algorithm behavior, simulation units, and how to reproduce a run.',
  },
];
function currentRoute() {
  const route = window.location.hash.slice(1) || '/';
  return route === '/about' ? '/docs' : route;
}
export default function App() {
  useEffect(() => {
    const pointer = () => {
      document.documentElement.dataset.inputMethod = 'pointer';
    };
    const keyboard = (event: KeyboardEvent) => {
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key))
        document.documentElement.dataset.inputMethod = 'keyboard';
    };
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('keydown', keyboard, true);
    return () => {
      document.removeEventListener('pointerdown', pointer, true);
      document.removeEventListener('keydown', keyboard, true);
      delete document.documentElement.dataset.inputMethod;
    };
  }, []);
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
  const [menu, setMenu] = useState(false);
  const [restored, setRestored] = useState<SavedRecord>();
  const heading = useRef<HTMLHeadingElement>(null);
  const navigation = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const previousRoute = useRef(route);
  useEffect(() => {
    const update = () => {
      const next = currentRoute();
      setRoute(next);
      setMenu(false);
      if (next !== '/experiments') setRestored(undefined);
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useLayoutEffect(() => {
    if (previousRoute.current !== route) heading.current?.focus();
    previousRoute.current = route;
  }, [route]);
  useLayoutEffect(() => {
    if (menu)
      navigation.current?.querySelector<HTMLAnchorElement>('a')?.focus();
  }, [menu]);
  const page = pages.find((page) => page.path === route);
  return (
    <div className="app-shell">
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
      <header className="app-header">
        <a className="wordmark" href="#/" aria-label="kernellab::">
          <span className="brand-mark">
            <Icon name="terminal" size={19} />
          </span>
          <span>
            <span className="wordmark-kernel">kernel</span>
            <span className="wordmark-lab">lab</span>
            <span className="wordmark-punctuation">
              <span>:</span>
              <span>:</span>
            </span>
          </span>
        </a>
        <div className="workspace-toolbar">
          <div className="workspace-breadcrumb">
            <Icon name={page?.icon ?? 'grid'} size={16} />
            <span>{page?.label ?? 'Page not found'}</span>
          </div>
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
          <button
            className="navigation-toggle"
            ref={menuButton}
            type="button"
            aria-label={menu ? 'Close navigation' : 'Open navigation'}
            aria-expanded={menu}
            aria-controls="workspace-navigation"
            onClick={() => setMenu(!menu)}
          >
            <Icon name={menu ? 'close' : 'menu'} />
          </button>
        </div>
      </header>
      <aside className="workspace-sidebar" data-open={menu}>
        <nav
          ref={navigation}
          id="workspace-navigation"
          aria-label="Primary"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && menu) {
              setMenu(false);
              menuButton.current?.focus();
            }
          }}
        >
          {['System', 'Analysis', 'Reference'].map((group) => (
            <div className="navigation-group" key={group}>
              <p className="navigation-group-label">{group}</p>
              <ul>
                {pages
                  .filter((destination) => destination.group === group)
                  .map((destination) => (
                    <li key={destination.path}>
                      <a
                        href={`#${destination.path}`}
                        aria-current={
                          route === destination.path ? 'page' : undefined
                        }
                        onClick={() => {
                          setMenu(false);
                          if (route === destination.path)
                            heading.current?.focus();
                        }}
                      >
                        <Icon name={destination.icon} size={17} />
                        <span>{destination.label}</span>
                      </a>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="sidebar-status">
          <span aria-hidden="true" className="status-light" />
          Local simulation
        </div>
      </aside>
      <div className="workspace-body">
        <main
          id="main-content"
          tabIndex={-1}
          className={
            route === '/' ? 'workspace-main overview-main' : 'workspace-main'
          }
        >
          <div className="page-intro">
            <h1 ref={heading} tabIndex={-1}>
              {page?.title ?? 'Page not found'}
            </h1>
            <p>
              {page?.text ??
                'This destination could not be found. Return home to explore KernelLab.'}
            </p>
          </div>
          {page?.path === '/' ? (
            <Overview />
          ) : page?.path === '/cpu' ? (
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
          ) : page?.path === '/docs' ? (
            <DocumentationScreen />
          ) : (
            <a className="button button-secondary" href="#/">
              Return home
            </a>
          )}
        </main>
      </div>
    </div>
  );
}
