import { useEffect, useLayoutEffect, useRef, useState } from 'react';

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
    text: 'CPU scheduling simulations are not yet available.',
  },
  {
    path: '/memory',
    title: 'Page Replacement',
    label: 'Page Replacement',
    text: 'Page replacement simulations are not yet available.',
  },
  {
    path: '/experiments',
    title: 'Experiments',
    label: 'Experiments',
    text: 'Experiments are not yet available.',
  },
  {
    path: '/saved',
    title: 'Saved Experiments',
    label: 'Saved Experiments',
    text: 'Saved experiments are not yet available.',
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
  const [route, setRoute] = useState(currentRoute);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousRoute = useRef(route);
  useEffect(() => {
    const update = () => setRoute(currentRoute());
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
    <div className="min-h-screen bg-slate-50 font-sans text-slate-900">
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
      <header className="border-b border-slate-200 px-6 py-6 sm:px-8">
        <div className="mx-auto max-w-5xl">
          <a className="text-xl font-semibold tracking-tight" href="#/">
            KernelLab
          </a>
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
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-4xl font-semibold tracking-tight"
        >
          {page?.title ?? 'Page not found'}
        </h1>
        <p className="mt-5 max-w-prose leading-7 text-slate-700">
          {page?.text ??
            'This destination could not be found. Return home to explore KernelLab.'}
        </p>
        {!page && (
          <a className="mt-6 inline-block underline" href="#/">
            Return home
          </a>
        )}
      </main>
    </div>
  );
}
